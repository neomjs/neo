import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

const report = (...args) => console.log('WALK ' + args.map(arg => typeof arg === 'string' ? arg : JSON.stringify(arg)).join(' | '));

test.describe('member rows walk', () => {
    test.beforeAll(ensureDocsOutput);

    for (const size of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
        for (const id of ['Neo.button.Base', 'Neo.grid.Container', 'Neo.form.field.Text']) {
            test(`${id} at ${size.width}`, async ({page}) => {
                const errors = [];

                page.on('pageerror', error => errors.push(error.message));
                await page.setViewportSize(size);
                await page.goto('/docs/index.html#/reference/' + id);
                await expect(page.locator('.reference-content h1')).toHaveText(id);
                await expect(page.locator('.member-card').first()).toBeVisible();
                await page.waitForTimeout(1500);

                report('rows', id, String(size.width), await page.evaluate(() => {
                    const article = document.querySelector('.reference-content'),
                          cards   = [...article.querySelectorAll('.member-card')].filter(card => card.querySelector('.member-card-head, .member-card-name')),
                          heights = cards.map(card => card.getBoundingClientRect().height).sort((a, b) => a - b),
                          sum     = heights.reduce((total, height) => total + height, 0),
                          ids     = [...document.querySelectorAll('[id]')].map(node => node.id),
                          out     = [];

                    cards.forEach(card => {
                        const {left, right} = card.getBoundingClientRect();

                        card.querySelectorAll('*').forEach(node => {
                            const box = node.getBoundingClientRect();

                            if (box.width && (box.right > right + 1 || box.left < left - 13)) {
                                out.push([card.innerText.split('\n')[0], node.className || node.tagName, Math.round(box.right - right)])
                            }
                        })
                    });

                    return {
                        cards    : cards.length,
                        sum      : Math.round(sum),
                        mean     : +(sum / cards.length).toFixed(1),
                        median   : +heights[Math.floor(heights.length / 2)].toFixed(1),
                        max      : +heights.at(-1).toFixed(1),
                        article  : article.scrollHeight,
                        overflowX: article.scrollWidth - article.clientWidth,
                        doubleIds: ids.length - new Set(ids).size,
                        out      : out.length,
                        outFirst : out.slice(0, 4)
                    }
                }));

                await page.evaluate(() => {
                    window.changes = {added: 0, removed: 0, attributes: 0, text: 0};

                    const count = node => 1 + (node.querySelectorAll?.('*').length ?? 0);

                    new MutationObserver(records => records.forEach(({addedNodes, removedNodes, type}) => {
                        if (type === 'attributes') window.changes.attributes++;
                        if (type === 'characterData') window.changes.text++;
                        addedNodes.forEach(node => window.changes.added += count(node));
                        removedNodes.forEach(node => window.changes.removed += count(node))
                    })).observe(document.querySelector('.reference-content'), {
                        attributes: true, characterData: true, childList: true, subtree: true
                    })
                });

                const input = page.locator('.member-filter-input'),
                      total = await page.locator('.reference-content *').count();

                for (const key of ['w', 'i', 'Backspace', 'Backspace']) {
                    const start = Date.now();

                    await page.evaluate(() => Object.assign(window.changes, {added: 0, removed: 0, attributes: 0, text: 0}));
                    await input.press(key);
                    await page.waitForTimeout(900);
                    report('key', id, String(size.width), key, {
                        ...await page.evaluate(() => window.changes),
                        cards: await page.locator('.member-card').count(),
                        nodes: await page.locator('.reference-content *').count(),
                        total,
                        ms   : Date.now() - start
                    })
                }

                await input.fill('rowHeight');
                await page.waitForTimeout(900);
                report('screen', id, String(size.width), await page.evaluate(() => {
                    const rect = selector => {
                        const box = document.querySelector('.reference-content ' + selector)?.getBoundingClientRect();
                        return box ? [box.top, box.height].map(Math.round) : null
                    };

                    return {
                        article: rect('.docs-class'),
                        filter : rect('.member-filter-input'),
                        row    : rect('.member-card'),
                        name   : document.querySelector('.member-card-name, .member-card a')?.textContent
                    }
                }));
                report('errors', id, String(size.width), errors)
            })
        }
    }
});
