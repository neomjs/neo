import {expect, test}      from '../../fixtures.mjs';
import {ensureDocsOutput} from '../../util/docsOutput.mjs';

/*
 * Prints where each block above the first row stands, on both hosts and both sizes.
 */
const HOSTS = [
    {name: 'Docs',   base: '/docs/index.html#/reference/'},
    {name: 'Portal', base: '/docs-preview/'}
];

test.beforeAll(ensureDocsOutput);

for (const host of HOSTS) {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
        test(`${host.name} ${width}`, async ({page}) => {
            const article = page.locator('.reference-content');

            await page.setViewportSize({width, height});

            for (const id of ['Neo.button.Base', 'Neo.grid.Container', 'Neo.tab.Container', 'Neo.form.field.Text', 'Neo.tree.List']) {
                await page.goto(host.base + id);
                await expect(article.locator('h1')).toHaveText(id);
                await expect(article.locator('.class-stage .neo-container').first()).toBeVisible();
                await page.waitForTimeout(700);

                const boxes = await article.evaluate(node => {
                    const box  = element => {
                              const rect = element.getBoundingClientRect();
                              return [Math.round(rect.top), Math.round(rect.height)]
                          },
                          list = [];

                    for (const selector of ['.docs-class', '.class-intro', '.class-items']) {
                        for (const child of node.querySelector(selector)?.children || []) {
                            list.push([child.className || child.tagName, ...box(child)])
                        }
                    }

                    for (const selector of ['.title-line > *', '.stage-body > *', '.class-items .filter-line > *', '.stage-code > *', '.stage-code pre']) {
                        node.querySelectorAll(selector).forEach(child => list.push([selector + ' ' + (child.className || child.tagName), ...box(child)]))
                    }

                    const component = node.querySelector('.docs-example-stage'),
                          rows      = [...node.querySelectorAll('.member-card')].slice(0, 2).map(box);

                    return {article: box(node), list, stage: component && box(component), rows}
                });

                console.log('WALK heights | ' + [host.name, width, id, JSON.stringify(boxes)].join(' | '))
            }
        })
    }
}
