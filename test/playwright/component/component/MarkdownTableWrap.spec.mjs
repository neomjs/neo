import {expect, test} from '@playwright/test';

const markdown = [
    '---',
    'author: "Maryam"',
    'status: "Active"',
    '---',
    '',
    'Surrounding prose stays anchored to the article container width.',
    '',
    '| Topic | The answer today | Ref |',
    '| --- | --- | --- |',
    '| Adoption | One npm package, `neo.mjs`, which holds the whole engine | Docs |',
    '| Team | One human at the merge gate and thirteen named AI peers; 1,264 pull requests merged in 30 days | Log |',
    '| Implementation | App code runs in a worker with no DOM access, and no string is run unless you load one of two named parts | Guide |',
    '',
    '| Figure | Where it comes from |',
    '| --- | --- |',
    '| The suites run in Chrome | `channel: \'chrome\'` in `test/playwright/playwright.config.e2e.mjs` and `playwright.config.matrix.mjs` |',
    '| Module workers in every environment | `src/worker/Manager.mjs`: `new cls(filePath, {name, type: \'module\'})` |',
    '',
    '| Component | Responsibility | Architecture | StateOwner | Persistence | Transport | Lifecycle | Verification |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| Container | Synchronization | Multithreaded | Provider | IndexedDB | Broadcast | Destructor | Playwright |'
].join('\n');

for (const viewport of [
    {containerWidth: 737, height: 900, width: 1440},
    {containerWidth: 358, height: 844, width: 390}
]) {
    test(`2–3 column tables fit while 8-column tables scroll at ${viewport.width}px`, async ({page}) => {
        await page.setViewportSize({height: viewport.height, width: viewport.width});
        await page.goto('test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const id = await page.evaluate(async ({containerWidth, value}) => {
            const result = await Neo.worker.App.createNeoInstance({
                importPath: '../component/Markdown.mjs',
                ntype     : 'markdown',
                parentId  : 'component-test-viewport',
                style     : {maxWidth: `${containerWidth}px`, width: `${containerWidth}px`},
                value
            });

            if (!result.success) {
                throw new Error(`Component creation failed: ${result.error.message}`)
            }

            return result.id
        }, {containerWidth: viewport.containerWidth, value: markdown});

        try {
            const article  = page.locator(`#${id}`),
                  wrappers = article.locator('.neo-markdown-table-wrapper');

            await expect(wrappers).toHaveCount(3);
            await page.evaluate(() => document.fonts.ready);

            const geometry = await article.evaluate(root => {
                const details     = root.querySelector('details'),
                      prose       = root.querySelector('p'),
                      frontmatter = root.querySelector('.neo-frontmatter-table');

                if (details) {
                    details.open = true
                }

                const findWordLineCount = (container, word) => {
                          const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
                          let node;

                          while ((node = walker.nextNode())) {
                              const start = node.nodeValue.indexOf(word);

                              if (start !== -1) {
                                  const range = document.createRange();
                                  range.setStart(node, start);
                                  range.setEnd(node, start + word.length);
                                  return range.getClientRects().length
                              }
                          }

                          return 0
                      },
                      tables            = [...root.querySelectorAll('.neo-markdown-table-wrapper')].map(wrapper => {
                          const table = wrapper.querySelector('table'),
                                prev  = wrapper.scrollLeft;

                          wrapper.scrollLeft = wrapper.scrollWidth;

                          const scrolled = wrapper.scrollLeft;
                          wrapper.scrollLeft = prev;

                          return {
                              overflowX    : getComputedStyle(wrapper).overflowX,
                              scrolled,
                              tableScrollW : table.scrollWidth,
                              tableWidth   : Math.round(table.getBoundingClientRect().width),
                              wrapperClient: wrapper.clientWidth,
                              wrapperScroll: wrapper.scrollWidth
                          }
                      });

                return {
                    docScrollW      : document.documentElement.scrollWidth,
                    frontmatterWidth: frontmatter ? Math.round(frontmatter.getBoundingClientRect().width) : null,
                    innerWidth      : window.innerWidth,
                    proseRight      : Math.round(prose.getBoundingClientRect().right),
                    rootRight       : Math.round(root.getBoundingClientRect().right),
                    tables,
                    wordLines       : findWordLineCount(root.querySelectorAll('.neo-markdown-table-wrapper')[0], 'Implementation')
                }
            });

            expect(geometry.docScrollW).toBeLessThanOrEqual(geometry.innerWidth);
            expect(geometry.proseRight).toBeLessThanOrEqual(geometry.rootRight + 1);
            expect(geometry.wordLines, `long word must stay on one line at ${viewport.width}px`).toBe(1);

            // 3-column and 2-column tables wrap cleanly inside the wrapper with zero horizontal overflow.
            for (const index of [0, 1]) {
                const table = geometry.tables[index];
                expect(table.wrapperScroll, `table ${index} must fit wrapper at ${viewport.width}px`).toBeLessThanOrEqual(table.wrapperClient + 1);
                expect(table.tableWidth, `table ${index} width must fit wrapper at ${viewport.width}px`).toBeLessThanOrEqual(table.wrapperClient + 1);
                expect(table.scrolled, `table ${index} should not need horizontal scroll`).toBe(0)
            }

            // 8-column table preserves scoped horizontal scrolling inside .neo-markdown-table-wrapper.
            const wide = geometry.tables[2];
            expect(wide.overflowX).toBe('auto');
            expect(wide.wrapperScroll).toBeGreaterThan(wide.wrapperClient);
            expect(wide.scrolled).toBeGreaterThan(0);

            // Frontmatter table keeps compact fit-content sizing (not expanded to full width).
            expect(geometry.frontmatterWidth).toBeGreaterThan(0);
            expect(geometry.frontmatterWidth).toBeLessThan(viewport.containerWidth)
        } finally {
            await page.evaluate(componentId => Neo.worker.App.destroyNeoInstance(componentId), id)
        }
    })
}
