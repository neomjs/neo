import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

const PORTAL = '/docs/';

/**
 * @summary Changes the running example of a class page with the fields in its config rows.
 */
test.describe('API reference config fields', () => {
    let article, marked, reset, stage;

    test.beforeAll(ensureDocsOutput);

    test.beforeEach(({page}) => {
        article = page.locator('.reference-content');
        stage   = article.locator('.class-stage');
        marked  = stage.locator('.stage-code mark');
        reset   = stage.getByRole('button', {name: 'Reset the example'})
    });

    for (const size of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
        test(`the keyboard changes rowHeight of the running grid at ${size.width}×${size.height}`, async ({page}) => {
            const field   = article.getByRole('spinbutton', {name: 'rowHeight', exact: true}),
                  filter  = article.locator('.member-filter-input'),
                  gridRow = stage.locator('.neo-grid-row').first(),
                  row     = article.locator('.member-card').first();

            await page.setViewportSize(size);
            await page.goto(PORTAL + 'Neo.grid.Container');
            await expect(gridRow).toHaveCSS('height', '32px');

            await filter.focus();

            const box = await filter.boundingBox();

            await filter.fill('rowHeight');
            await expect(row.locator('.member-card-name')).toHaveText('rowHeight');
            // The counts beside it are shorter now
            expect(await filter.boundingBox()).toEqual(box);
            await expect(field).toHaveValue('32');
            await expect(field).toBeInViewport({ratio: 1});

            await row.locator('a').last().focus();
            await page.keyboard.press('Tab');
            await expect(field).toBeFocused();
            await page.keyboard.press('ControlOrMeta+a');
            await page.keyboard.type('44');

            await expect(gridRow).toHaveCSS('height', '44px');
            await expect(row).toHaveClass(/is-changed/);
            await expect(marked).toHaveText(/^\s*rowHeight\s*: 44,\s*$/);
            await expect(field).toBeFocused();

            await reset.click();
            await expect(gridRow).toHaveCSS('height', '32px');
            await expect(field).toHaveValue('32');
            await expect(article.locator('.is-changed')).toHaveCount(0);
            await expect(marked).toBeEmpty();
            await expect(marked).toBeHidden()
        });

        test(`the component stays in sight down to its last field at ${size.width}×${size.height}`, async ({page}) => {
            const button = stage.locator('.neo-button').first(),
                  field  = article.getByRole('spinbutton', {name: 'width', exact: true});

            await page.setViewportSize(size);
            await page.goto(PORTAL + 'Neo.button.Base');
            await expect(button).toHaveCSS('width', '150px');

            // `width` is inherited, and its row comes after all the others with a field
            await article.locator('.member-card').filter({has: page.locator('.member-card-control')}).nth(12).locator('a').first().focus();
            await page.keyboard.press('Tab');
            await expect(field).toBeFocused();
            await page.keyboard.press('ControlOrMeta+a');
            await page.keyboard.type('200');

            await expect(button).toHaveCSS('width', '200px');
            await expect(button).toBeInViewport({ratio: 1});
            await expect(field).toBeInViewport({ratio: 1});

            const {height, y} = await stage.boundingBox();

            expect((await field.boundingBox()).y).toBeGreaterThan(y + height);

            // The next members have no field, so the stage makes room
            await article.locator('.member-card:not(:has(.member-card-control))').nth(1).evaluate(node => node.scrollIntoView());
            await expect(stage).not.toBeInViewport()
        })
    }

    test('a field follows what a visitor does with the component', async ({page}) => {
        await page.goto(PORTAL + 'Neo.tab.Container');
        await stage.locator('.neo-tab-header-button').nth(1).click();

        await expect(article.getByRole('spinbutton', {name: 'activeIndex', exact: true})).toHaveValue('1');
        await expect(marked).toHaveText(/^\s*activeIndex\s*: 1,\s*$/)
    });

    test('Reset brings back the order of a grid which a visitor has sorted', async ({page}) => {
        const cell   = stage.locator('.neo-grid-row .neo-grid-cell').first(),
              header = stage.locator('.neo-grid-header-button').first();

        await page.goto(PORTAL + 'Neo.grid.Container');
        await expect(cell).toHaveText('Amara Okafor');

        await header.click();
        await header.click();
        await expect(cell).toHaveText('Zoe Papadopoulos');

        await reset.click();
        await expect(cell).toHaveText('Amara Okafor')
    });

    test('the copy button copies the whole code, with what a visitor has changed', async ({context, page}) => {
        const copy = stage.locator('.md-code-copy');

        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.goto(PORTAL + 'Neo.button.Base');
        await article.getByRole('textbox', {name: 'text', exact: true}).fill('Save');
        await expect(stage.locator('.neo-button-text').first()).toHaveText('Save');
        await expect(marked).toHaveText(/^\s*text\s*: 'Save',\s*$/);

        await copy.click();
        await expect(copy).toHaveText('Copied');
        expect(await page.evaluate(() => navigator.clipboard.readText()))
            .toBe((await stage.locator('.stage-code pre').textContent()).trimEnd())
    });

    test('a slider sends its row and the code, and nothing else of the page', async ({page}) => {
        const slider = article.getByRole('slider', {name: 'innerRadius', exact: true});

        await page.goto(PORTAL + 'Neo.component.Circle');
        await slider.scrollIntoViewIfNeeded();
        // What the component fires at its start is in the list by now. Later it would count as touched
        await expect(stage.locator('.events-list .event-name').first()).toHaveText('mounted');
        // The first valid change reveals the share action; measure subsequent slider updates.
        await slider.press('ArrowRight');
        await expect(page.getByRole('button', {name: 'Copy experiment link'})).toBeVisible();
        await page.evaluate(() => {
            window.touched = new Set();

            new MutationObserver(records => records.forEach(({target}) => {
                const element = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;

                window.touched.add(element.closest('.member-card')?.id ||
                    ['stage-code', 'stage-body'].find(cls => element.closest('.' + cls)) || element.outerHTML.slice(0, 200))
            })).observe(document.querySelector('.reference-content'), {
                attributes: true, characterData: true, childList: true, subtree: true
            })
        });

        const {height, width, x, y} = await slider.boundingBox();

        await page.mouse.move(x + 8, y + height / 2);
        await page.mouse.down();
        await page.mouse.move(x + width * .8, y + height / 2, {steps: 12});
        await page.mouse.up();

        const value = await slider.inputValue();

        await expect(marked).toHaveText(new RegExp(`^\\s*innerRadius\\s*: ${value},\\s*$`));
        await expect(article.locator('.member-card.is-changed .is-slider')).toHaveText(value);

        expect(await page.evaluate(() => [...window.touched].sort()))
            .toEqual(['Neo.component.Circle/config/innerRadius', 'stage-body', 'stage-code'])
    });

    test('the fields load with the first example which has controls', async ({page}) => {
        // Not the Portal: what its shared worker loads is no request of the page
        const loads = [],
              root  = '/docs/index.html#/reference/';

        page.context().on('request', request => {
            const {pathname} = new URL(request.url());

            pathname.endsWith('/ExampleControls.mjs') && loads.push(pathname)
        });

        await page.goto(root + 'Neo.container.Panel');
        await expect(stage.locator('.neo-panel').first()).toBeVisible();
        await expect(article.locator('.member-card-control')).toHaveCount(0);
        expect(loads).toEqual([]);

        await page.goto(root + 'Neo.button.Base');
        await expect(article.locator('.member-card-control input').first()).toBeVisible();
        expect(loads).toEqual(['/docs/app/view/ExampleControls.mjs'])
    })
});
