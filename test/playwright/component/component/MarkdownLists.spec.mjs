import {test, expect} from '@playwright/test';

let createdIds = [];

test.beforeEach(async ({page}) => {
    createdIds = [];
    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'})
});

test.afterEach(async ({page}) => {
    for (const id of createdIds.reverse()) {
        const result = await page.evaluate(targetId => Neo.worker.App.destroyNeoInstance(targetId), id);
        expect(result.success).toBe(true)
    }
});

test.describe('Neo.component.markdown.Component — nested lists, task checkboxes, and strikethrough', () => {
    test('AC-4: task checkboxes are disabled, read as checked/unchecked by assistive tech, and cannot be toggled', async ({page}) => {
        const markdown = [
            '- [x] Ship nested lists',
            '  - [ ] Add ~~old~~ docs link',
            '  - [X] Verify ~5 km~ stays plain text',
            '- [ ] Open follow-up',
            '  ```js',
            '  const ok = true;',
            '  ```',
            '  > Quoted note inside item'
        ].join('\n');

        const cmpId = await page.evaluate(async ({value}) => {
            const result = await Neo.worker.App.createNeoInstance({
                importPath: '../component/markdown/Component.mjs',
                ntype     : 'markdown-vdom',
                parentId  : 'component-test-viewport',
                value,
                virtualize: false
            });

            if (!result.success) {
                throw new Error(result.error)
            }

            return result.id
        }, {value: markdown});

        createdIds.push(cmpId);

        const root = page.locator(`#${cmpId}`);

        await expect(root).toBeVisible();

        const cbShip   = root.getByRole('checkbox', {name: 'Ship nested lists'}),
              cbDocs   = root.getByRole('checkbox', {name: 'Add old docs link'}),
              cbVerify = root.getByRole('checkbox', {name: 'Verify ~5 km~ stays plain text'}),
              cbOpen   = root.getByRole('checkbox', {name: 'Open follow-up'});

        await expect(cbShip).toBeDisabled();
        await expect(cbShip).toBeChecked();

        await expect(cbDocs).toBeDisabled();
        await expect(cbDocs).not.toBeChecked();

        await expect(cbVerify).toBeDisabled();
        await expect(cbVerify).toBeChecked();

        await expect(cbOpen).toBeDisabled();
        await expect(cbOpen).not.toBeChecked();

        // Force-clicking or pressing Space on disabled checkboxes must never change their state
        await cbDocs.click({force: true});
        await expect(cbDocs).not.toBeChecked();

        await cbShip.click({force: true});
        await expect(cbShip).toBeChecked();

        // Strikethrough renders <del> only for ~~double~~ tildes, never single ~
        await expect(root.locator('del')).toHaveCount(1);
        await expect(root.locator('del')).toHaveText('old');

        // Nested list, fenced code block, and blockquote sit inside their list items
        await expect(root.locator('ul > li > ul > li')).toHaveCount(2);
        await expect(root.locator('li pre.neo-md-code code.language-js')).toContainText('const ok = true;');
        await expect(root.locator('li blockquote.neo-md-quote p')).toHaveText('Quoted note inside item')
    });

    test('top-level single-line blockquote stays compact with zero outer child margins under content-visibility: auto', async ({page}) => {
        const cmpId = await page.evaluate(async () => {
            const result = await Neo.worker.App.createNeoInstance({
                importPath: '../component/markdown/Component.mjs',
                ntype     : 'markdown-vdom',
                parentId  : 'component-test-viewport',
                value     : '> One line of a quote.',
                virtualize: false
            });

            if (!result.success) {
                throw new Error(result.error)
            }

            return result.id
        });

        createdIds.push(cmpId);

        const root  = page.locator(`#${cmpId}`),
              quote = root.locator('blockquote.neo-md-quote'),
              para  = quote.locator('> p');

        await expect(quote).toBeVisible();
        await expect(para).toHaveText('One line of a quote.');

        const metrics = await quote.evaluate(el => {
            const child      = el.firstElementChild,
                  quoteRect  = el.getBoundingClientRect(),
                  childStyle = getComputedStyle(child);

            return {
                height      : quoteRect.height,
                marginTop   : parseFloat(childStyle.marginTop),
                marginBottom: parseFloat(childStyle.marginBottom)
            }
        });

        expect(metrics.marginTop).toBe(0);
        expect(metrics.marginBottom).toBe(0);
        expect(metrics.height).toBeLessThan(30)
    });
});
