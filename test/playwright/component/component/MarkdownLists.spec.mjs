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

    test('incremental char-by-char streaming of task items, loose lists, nested lists, and strikethrough matches one-shot DOM at every step', async ({page}) => {
        const docs = [
            '- [ ] **Harbour** is open\n- [x] Second item',
            '- one **two** x\n\n- two',
            '- one\n\n- two',
            '- first\n\n  second',
            '- [ ] first **bold** tail\n\n- [x] second',
            '- a\n- b\n  - x\n  - y\n\n- c',
            '~~**hi** x~~'
        ];

        const [streamedId, freshId] = await page.evaluate(async () => {
            const create = async () => {
                const result = await Neo.worker.App.createNeoInstance({
                    importPath: '../component/markdown/Component.mjs',
                    ntype     : 'markdown-vdom',
                    parentId  : 'component-test-viewport',
                    value     : null,
                    virtualize: false
                });

                if (!result.success) {
                    throw new Error(result.error)
                }

                return result.id
            };

            return [await create(), await create()]
        });

        createdIds.push(streamedId, freshId);

        await page.locator(`#${streamedId}`).waitFor({state: 'attached'});
        await page.locator(`#${freshId}`).waitFor({state: 'attached'});

        const failures = await page.evaluate(async ({docs, freshId, streamedId}) => {
            const waitForStep = (id, prop, expected) => new Promise((resolve, reject) => {
                const el       = document.getElementById(id),
                      deadline = performance.now() + 5000;

                const check = () => {
                    if (el.style.getPropertyValue(prop) === expected) {
                        resolve()
                    } else if (performance.now() > deadline) {
                        reject(new Error(`Timed out waiting for ${id} ${prop}=${expected} (got ${el.style.getPropertyValue(prop)})`))
                    } else {
                        requestAnimationFrame(check)
                    }
                };

                check()
            });

            const serializeChildren = parent => Array.from(parent.childNodes, node => {
                if (node.nodeType === Node.COMMENT_NODE) {
                    return ''
                }

                if (node.nodeType === Node.TEXT_NODE) {
                    return node.nodeValue
                }

                if (node.nodeType === Node.ELEMENT_NODE) {
                    const tag   = node.tagName.toLowerCase(),
                          cls   = Array.from(node.classList).sort().join(' '),
                          attrs = Array.from(node.attributes)
                              .filter(attr => attr.name !== 'id' && attr.name !== 'class' && attr.name !== 'style')
                              .sort((a, b) => a.name.localeCompare(b.name))
                              .map(attr => ` ${attr.name}=${JSON.stringify(attr.value)}`)
                              .join('');

                    let props = '';

                    if (tag === 'input') {
                        props = ` [checked=${node.checked},disabled=${node.disabled}]`;
                        return `<${tag}${cls ? ` class="${cls}"` : ''}${attrs}${props}>`
                    }

                    if (tag === 'hr') {
                        return `<${tag}${cls ? ` class="${cls}"` : ''}${attrs}>`
                    }

                    return `<${tag}${cls ? ` class="${cls}"` : ''}${attrs}>${serializeChildren(node)}</${tag}>`
                }

                return ''
            }).join('');

            const streamedEl = document.getElementById(streamedId),
                  freshEl    = document.getElementById(freshId),
                  mismatches = [];

            let stepSeq = 0;

            for (const doc of docs) {
                stepSeq++;
                const resetTag = `reset-${stepSeq}`;

                await Neo.worker.App.setConfigs({id: streamedId, style: {'--stream-step': resetTag}, value: null});
                await waitForStep(streamedId, '--stream-step', resetTag);

                for (let end = 1; end <= doc.length; end++) {
                    stepSeq++;
                    const slice   = doc.slice(0, end),
                          stepTag = String(stepSeq),
                          clrTag  = `clear-${stepSeq}`;

                    await Neo.worker.App.setConfigs({id: streamedId, style: {'--stream-step': stepTag}, value: slice});
                    await Neo.worker.App.setConfigs({id: freshId, style: {'--fresh-step': clrTag}, value: null});
                    await waitForStep(freshId, '--fresh-step', clrTag);
                    await Neo.worker.App.setConfigs({id: freshId, style: {'--fresh-step': stepTag}, value: slice});

                    await Promise.all([
                        waitForStep(streamedId, '--stream-step', stepTag),
                        waitForStep(freshId, '--fresh-step', stepTag)
                    ]);

                    const got  = serializeChildren(streamedEl),
                          want = serializeChildren(freshEl);

                    if (got !== want) {
                        mismatches.push({doc, end, got, slice, want});
                        break
                    }
                }
            }

            return mismatches
        }, {docs, freshId, streamedId});

        expect(failures).toEqual([])
    });
});
