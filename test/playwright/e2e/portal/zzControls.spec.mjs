import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

const PORTAL = '/docs-preview/',
      report = (...args) => console.log('WALK ' + args.map(arg => typeof arg === 'string' ? arg : JSON.stringify(arg)).join(' | '));

test.describe('config rows change the component', () => {
    let article, errors, stage;

    test.beforeAll(ensureDocsOutput);

    test.beforeEach(({page}) => {
        article = page.locator('.reference-content');
        errors  = [];
        stage   = article.locator('.class-stage');

        page.on('pageerror', error => errors.push(error.message))
    });

    test.afterEach(() => {
        report('errors', test.info().title, errors);
        expect(errors).toEqual([])
    });

    for (const size of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
        test(`rowHeight changes the grid at ${size.width}`, async ({page}) => {
            await page.setViewportSize(size);
            await page.goto(PORTAL + 'Neo.grid.Container');
            await expect(stage.locator('.neo-grid-row').first()).toBeVisible();

            const row   = article.locator('.member-card').first(),
                  input = row.locator('.member-card-control input'),
                  seen  = [];

            await article.locator('.member-filter-input').fill('rowHeight');
            await expect(row.locator('.member-card-name')).toHaveText('rowHeight');
            await expect(input).toHaveValue('32');
            report('screen', String(size.width), {
                stage: await stage.boundingBox(),
                row  : await row.boundingBox(),
                input: await input.boundingBox(),
                grid : await stage.locator('.neo-grid-container').boundingBox(),
                code : await stage.locator('.stage-code').boundingBox()
            });
            await expect(input).toBeInViewport({ratio: 1});

            await page.exposeFunction('sawHeight', height => seen.push(height));
            await page.evaluate(() => {
                const node = document.querySelector('.class-stage .neo-grid-row');
                let last;

                (function look() {
                    const {height} = node.getBoundingClientRect();
                    height !== last && window.sawHeight(last = height);
                    requestAnimationFrame(look)
                })()
            });

            await input.click();
            await page.keyboard.press('ControlOrMeta+a');
            await page.keyboard.type('44', {delay: 150});
            await expect(input).toBeFocused();
            await expect(stage.locator('.neo-grid-row').first()).toHaveCSS('height', '44px');
            await expect(row).toHaveClass(/is-changed/);
            await expect(stage.locator('.stage-code mark')).toHaveText(/^\s*rowHeight\s*: 44,\s*$/);
            report('heights', String(size.width), seen);
            report('changed', String(size.width), {
                row  : await row.boundingBox(),
                input: await input.boundingBox(),
                name : await input.evaluate(node => [node.getAttribute('aria-label'), node.getAttribute('aria-labelledby'), node.labels?.length])
            });

            await stage.locator('.stage-reset').click();
            await expect(stage.locator('.neo-grid-row').first()).toHaveCSS('height', '32px');
            await expect(input).toHaveValue('32');
            await expect(article.locator('.is-changed, .stage-code mark')).toHaveCount(0)
        })
    }

    test('the field follows what a visitor does with the component', async ({page}) => {
        await page.goto(PORTAL + 'Neo.tab.Container');
        await stage.locator('.neo-tab-header-button').nth(1).click();

        const input = page.locator('[id="Neo.tab.Container/config/activeIndex"] input');

        await expect(input).toHaveValue('1');
        await expect(stage.locator('.stage-code mark')).toHaveText(/^\s*activeIndex\s*: 1,\s*$/)
    });

    test('Reset brings a sorted grid back', async ({page}) => {
        await page.goto(PORTAL + 'Neo.grid.Container');

        const cells  = stage.locator('.neo-grid-row .neo-grid-cell'),
              header = stage.locator('.neo-grid-header-button').first();

        await expect(cells.first()).toBeVisible();

        const before = await cells.first().innerText();

        await header.click();
        await header.click();
        await page.waitForTimeout(500);
        report('sorted', before, await cells.first().innerText());
        await stage.locator('.stage-reset').click();
        await page.waitForTimeout(800);
        await expect(cells.first()).toHaveText(before)
    });

    test('a slider sends the marked row and the code, nothing else', async ({page}) => {
        const ids = ['Neo.button.Base', 'Neo.component.Circle', 'Neo.component.Avatar', 'Neo.form.field.Text', 'Neo.component.Progress'];

        for (const id of ids) {
            await page.goto(PORTAL + id);
            await page.waitForTimeout(1500);

            const slider = article.locator('.member-card-control input[type=range]').first();

            if (!await slider.count()) {
                report('slider', id, 'none');
                continue
            }

            await slider.scrollIntoViewIfNeeded();
            await page.evaluate(() => {
                window.touched = new Set();

                new MutationObserver(records => records.forEach(({addedNodes, target, type}) => {
                    const element = target.nodeType === 1 ? target : target.parentElement;

                    window.touched.add([type, addedNodes.length ? 'added' : '', element?.closest('.member-card')?.id ||
                        (element?.closest('.stage-code') ? 'code' : element?.closest('.stage-body') ? 'component' : element?.className)].join(' '))
                })).observe(document.querySelector('.reference-content'), {
                    attributes: true, characterData: true, childList: true, subtree: true
                })
            });

            const {height, width, x, y} = await slider.boundingBox();

            await page.mouse.move(x + 8, y + height / 2);
            await page.mouse.down();
            await page.mouse.move(x + width * .8, y + height / 2, {steps: 12});
            await page.mouse.up();
            await page.waitForTimeout(700);
            report('slider', id, {box: [x, y, width, height].map(Math.round), touched: await page.evaluate(() => [...window.touched])})
        }
    });

    test('the copy button copies the whole code', async ({context, page}) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.goto(PORTAL + 'Neo.button.Base');
        await expect(stage.locator('.neo-button').first()).toBeVisible();
        await stage.locator('.md-code-copy').click();
        await expect(stage.locator('.md-code-copy')).toHaveClass(/is-copied/);

        const text = await page.evaluate(() => navigator.clipboard.readText());

        report('copied', text);
        expect(text).toContain('Neo.button.Base')
    });

    test('a page without controls loads no form field', async ({page}) => {
        const loads = [];

        page.context().on('request', request => {
            const path = new URL(request.url()).pathname;

            if (/\/src\/form\/field\//.test(path)) loads.push(path)
        });

        await page.goto('/docs/index.html#/reference/Neo.core.Base');
        await expect(article.locator('h1')).toHaveText('Neo.core.Base');
        await page.waitForTimeout(1500);
        report('fields loaded on core.Base', loads);

        await page.goto('/docs/index.html#/reference/Neo.button.Base');
        await expect(article.locator('.member-card-control input').first()).toBeVisible();
        report('fields loaded on button.Base', loads)
    });

    test('the code stands open beside the component', async ({page}) => {
        for (const id of ['Neo.button.Base', 'Neo.grid.Container', 'Neo.tab.Container']) {
            for (const width of [1440, 1100, 700, 390]) {
                await page.setViewportSize({width, height: 900});
                await page.goto(PORTAL + id);
                await expect(stage.locator('.docs-example-stage > *').first()).toBeVisible();
                await page.waitForTimeout(500);
                report('beside', id, String(width), await page.evaluate(() => {
                    const rect = selector => {
                        const node = document.querySelector('.reference-content ' + selector);
                        if (!node) return null;
                        const {height, width, x, y} = node.getBoundingClientRect();
                        return [x, y, width, height].map(Math.round)
                    };

                    return {
                        article : rect('.class-stage'),
                        bar     : rect('.stage-bar'),
                        body    : rect('.stage-body'),
                        code    : rect('.stage-code'),
                        pre     : rect('.stage-code pre'),
                        summary : rect('.stage-code summary'),
                        display : getComputedStyle(document.querySelector('.stage-code summary')).display,
                        firstRow: rect('.member-card'),
                        filter  : rect('.member-filter-input')
                    }
                }))
            }
        }
    })
});
