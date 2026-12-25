/* global __storeStreamWitness */
import {expect, test} from '../../fixtures.mjs';

/**
 * @summary `examples/grid/issues`, neomjs/neo's own issues from a committed snapshot: every row is as tall as its
 * tallest wrapped text in all three bodies, a locked column's header menu filters by value and clears, its filter list
 * draws cleanly in both neo themes, only the sorted header announces `aria-sort`, and the snapshot's days read the
 * same in every time zone.
 *
 * The oracle is the browser's layout, as in `ContentSizedRowsExample`: a row needs its tallest `.neo-grid-cell-text`
 * plus the cell's padding and borders. The example loads its snapshot from neomjs/pages through the GitHub CDN; the
 * spec serves eight issues of the same shape in its place, so a run needs no network. Author avatars come from
 * github.com; the spec answers them with a 404, so each author shows an initial.
 */
const APP      = 'examples/grid/issues/index.html',
      GRID     = '.issues-grid',
      SNAPSHOT = 'https://raw.githubusercontent.com/neomjs/pages/main/resources_pub/data/neo_issues.json',
      long     = 'The grid measures each wrapped cell before its row mounts, so the row grows to its tallest text. ',
      // One-line and multi-line texts, every state, and calendar days in UTC, as the snapshot holds them
      issues   = [
          {id: 108, title: 'Content-sized rows keep the row you are reading still while the rows around it are measured', summary: long.repeat(2), type: 'Feature', area: 'Grid',  state: 'Open',        author: 'neo-opus-ada',   created: '2026-10-15', comments: 4},
          {id: 107, title: 'Header menus count values',                    summary: 'Counts follow the other filters.',                 type: 'Bug',     area: 'Core',  state: 'Closed',      author: 'neo-gpt',        created: '2026-10-14', comments: 2},
          {id: 106, title: 'Document the release path',                    summary: long,                                               type: 'Task',    area: 'Docs',  state: 'Closed',      author: 'neo-opus-grace', created: '2026-10-12', comments: 0},
          {id: 105, title: 'Locked columns align with the center region',  summary: long.repeat(3),                                     type: 'Epic',    area: 'Grid',  state: 'Not planned', author: 'neo-opus-vega',  created: '2026-10-03', comments: 7},
          {id: 104, title: 'Release path, filed twice',                    summary: 'Tracked elsewhere.',                               type: 'Task',    area: 'Build', state: 'Duplicate',   author: 'neo-gpt-emmy',   created: '2026-09-30', comments: 1},
          {id: 103, title: 'A store refilled mid-update keeps its rows',   summary: long,                                               type: 'Bug',     area: 'Core',  state: 'Closed',      author: 'neo-fable',      created: '2026-09-21', comments: 3},
          {id: 102, title: 'Dark theme for the examples',                  summary: 'Every example follows the theme switch.',          type: 'Feature', area: 'Docs',  state: 'Open',        author: 'neo-gpt-sophie', created: '2026-09-18', comments: 0},
          {id: 101, title: 'A grid sizes each row to its tallest wrapped cell across its locked and center bodies', summary: long, type: 'Feature', area: 'Grid', state: 'Closed', author: 'neo-opus-ada', created: '2026-09-14', comments: 5}
      ];

/**
 * @summary Opens the showcase on the issues above, with every avatar answered by a 404.
 * @param {import('@playwright/test').Page} page
 * @param {Object} [neuralLink] Enable the App Worker client only for tests that read the Store.
 */
async function openShowcase(page, neuralLink) {
    if (neuralLink) {
        await neuralLink.routeConfig(page, config => ({...config, useAiClient: true}))
    }

    await page.route('https://github.com/**', route => route.fulfill({status: 404}));
    // The store appends its paging parameters (`?page=1&pageSize=0`), so the pattern ends in a wildcard
    await page.route(`${SNAPSHOT}*`, route => route.fulfill({json: issues}));
    await page.goto(APP)
}

/**
 * Per rendered record: its row height in each body, the height its wrapped texts need, and its State label.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{heights: Number[], natural: Number, state: String|null}[]>}
 */
async function readRows(page) {
    return page.evaluate(grid => {
        const rows = new Map();

        document.querySelectorAll(`${grid} .neo-grid-body`).forEach(body => {
            body.querySelectorAll('.neo-grid-row').forEach(row => {
                // A row of the visible pool, not one the grid renders hidden to measure ahead
                if (row.style.display === 'none' || !row.dataset.recordId || row.closest('.neo-grid-row-measure')) {
                    return
                }

                const entry = rows.get(row.dataset.recordId) ?? {heights: [], natural: 0, state: null},
                      state = row.querySelector('[data-field="state"]');

                entry.heights.push(Math.round(row.getBoundingClientRect().height));

                row.querySelectorAll('.neo-grid-cell-text').forEach(text => {
                    const style  = getComputedStyle(text.closest('.neo-grid-cell')),
                          chrome = ['padding-top', 'padding-bottom', 'border-top-width', 'border-bottom-width']
                              .reduce((sum, property) => sum + parseFloat(style.getPropertyValue(property)), 0);

                    entry.natural = Math.max(entry.natural, Math.ceil(text.getBoundingClientRect().height + chrome))
                });

                if (state) {
                    entry.state = state.textContent.trim()
                }

                rows.set(row.dataset.recordId, entry)
            })
        });

        return [...rows.values()]
    }, GRID)
}

/**
 * The page's App Worker, for arms that drive the engine where no pointer can time it.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<import('@playwright/test').Worker>}
 */
async function appWorker(page) {
    const isApp = worker => worker.url().includes('/worker/App');

    await expect.poll(() => page.workers().some(isApp)).toBe(true);
    return page.workers().find(isApp)
}

/**
 * The grid's centre header toolbar. Runs in the page, passed as source.
 * @param {String} grid
 * @returns {HTMLElement}
 */
const centreToolbarOf = grid => [...document.querySelectorAll(`${grid} .neo-grid-header-button`)]
    .find(node => node.textContent.trim() === 'Area').closest('.neo-grid-header-toolbar');

/**
 * @summary Reads the centre header's and the horizontal scrollbar's `scrollLeft`, rounded.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{header: Number, scrollbar: Number}>}
 */
function readHorizontal(page) {
    return page.evaluate(([grid, toolbarOf]) => ({
        header   : Math.round(eval(toolbarOf)(grid).scrollLeft),
        scrollbar: Math.round(document.querySelector(`${grid} .neo-grid-horizontal-scrollbar`).scrollLeft)
    }), [GRID, centreToolbarOf.toString()])
}

/**
 * @summary Scrolls the grid to its end through the scrollbar, the single source of the horizontal position, and
 * waits for the header to follow. The centre region overflows at 900 px while staying above the 760 px mobile lock
 * breakpoint.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{header: Number, scrollbar: Number}>}
 */
async function scrollToEnd(page) {
    await page.setViewportSize({width: 900, height: 600});
    await page.evaluate(grid => {
        const node = document.querySelector(`${grid} .neo-grid-horizontal-scrollbar`);
        node.scrollLeft = node.scrollWidth
    }, GRID);
    await expect.poll(async () => {
        const {header, scrollbar} = await readHorizontal(page);
        return scrollbar > 0 && header === scrollbar
    }, {message: 'the header follows the scrolled grid'}).toBe(true);

    return readHorizontal(page)
}

test('streamed batches preserve the scrolled view through completion', async ({page, neuralLink}) => {
    await page.setViewportSize({width: 1600, height: 900});
    await openShowcase(page, neuralLink);
    await expect(page.locator(`${GRID} .neo-grid-row`).first()).toBeVisible({timeout: 30000});
    const app    = await neuralLink.connectToApp('Neo.examples.grid.issues'),
          worker = await appWorker(page), gridId = await page.locator(GRID).getAttribute('id'),
          read   = () => app.getComponent(gridId, ['store.count', 'store.isStreaming']);
    expect((await read())['store.count']).toBe(issues.length);

    const viewId = await worker.evaluate(async id => {
        const {default: Stream}     = await import('/src/data/parser/Stream.mjs'),
              {default: Connection} = await import('/src/data/connection/Base.mjs'),
              grid                  = Neo.get(id), store = grid.store;
        grid.contentSizedRows = false;
        store.pipeline.parser = {module: Stream, initialChunkSize: 100, chunkSize: 100, initialBurstCount: 0};
        store.pipeline.connection = {module: Connection};
        await store.pipeline.parser.ready();
        let controller;
        const stream = new ReadableStream({start(value) {controller = value}});
        store.pipeline.connection.read = async () => ({stream, total: 0});
        // Records the view's scroll-to-top dispatches: an ordinary load sends one per grid body (grid.Body#onStoreLoad)
        const access = Neo.main.DomAccess, scrollTo = access.scrollTo, resets = [];
        access.scrollTo = function(data) {
            const result = scrollTo.call(this, data);
            data.id === grid.view.id && data.direction === 'top' && resets.push(result);
            return result
        };
        globalThis.__storeStreamWitness = {controller, loading: store.load(), resets, restore: () => {access.scrollTo = scrollTo}};
        return grid.view.id
    }, gridId);
    const resetCount = () => worker.evaluate(() => __storeStreamWitness.resets.length);
    const enqueue    = (from, count) => worker.evaluate(({from, count}) => {
        const rows = Array.from({length: count}, (_, i) => ({
            id  : from + i, title: 'Stream record ' + (from + i), summary: 'Controlled arriving batch',
            type: 'Task', area: 'Grid', state: 'Open', author: 'neo-gpt-sophie', created: '2026-11-07', comments: 0
        }));
        __storeStreamWitness.controller.enqueue(new TextEncoder().encode(rows.map(JSON.stringify).join('\n') + '\n'))
    }, {from, count});

    try {
        // The load that opens the stream is an ordinary one, so the bodies scroll the view to the top after
        // grid.Body#onStoreLoad's 50ms. Wheel only once those resets landed: one applied after the wheel reads 0.
        await worker.evaluate(async () => {
            await new Promise(resolve => setTimeout(resolve, 50));
            await Promise.all(__storeStreamWitness.resets)
        });
        const resets = await resetCount();
        expect(resets).toBeGreaterThan(0);

        await enqueue(1, 200);
        await expect.poll(async () => (await read())['store.count']).toBe(200);
        expect((await read())['store.isStreaming']).toBe(true);
        const view = page.locator(`[id="${viewId}"]`), scrollTop = () => view.evaluate(node => node.scrollTop);
        await view.hover();
        await page.mouse.wheel(0, 600);
        await expect.poll(scrollTop).toBeGreaterThan(300);
        await page.waitForTimeout(150);
        const position = await scrollTop();

        for (const from of [201, 301, 401]) {
            await enqueue(from, 100);
            await expect.poll(async () => (await read())['store.count']).toBe(from + 99);
            expect((await read())['store.isStreaming']).toBe(true);
            // The ordinary-load reset is dispatched after 50ms; observe past that boundary for each batch.
            await page.waitForTimeout(150);
            expect(await scrollTop()).toBe(position);
            expect(await resetCount()).toBe(resets)
        }
        await worker.evaluate(async () => {
            __storeStreamWitness.controller.close();
            await __storeStreamWitness.loading
        });
        await expect.poll(async () => (await read())['store.isStreaming']).toBe(false);
        await page.waitForTimeout(150);
        expect(await scrollTop()).toBe(position);
        expect(await resetCount()).toBe(resets)
    } finally {
        await worker.evaluate(() => {
            try {__storeStreamWitness.controller.close()} catch {}
            __storeStreamWitness.restore();
            delete globalThis.__storeStreamWitness
        })
    }
});

for (const dir of ['ltr', 'rtl']) {
    test(`the locked State picker keeps its options and counts on screen in ${dir} (#24684)`, async ({page, neuralLink}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await openShowcase(page, neuralLink);
        await expect(page.locator(`${GRID} .neo-grid-row`).first()).toBeVisible();
        await page.evaluate(dir => document.documentElement.dir = dir, dir);

        const app     = await neuralLink.connectToApp('Neo.examples.grid.issues'),
              gridId  = await page.locator(GRID).getAttribute('id'),
              count   = async () => (await app.getComponent(gridId, ['store.count']))['store.count'],
              header  = text => page.locator(`${GRID} .neo-grid-menu-wrapper`).filter({hasText: text}),
              state   = header('State'),
              menu    = page.locator('.neo-grid-column-menu:visible'),
              matches = issues.filter(issue => issue.state === 'Open').length,
              option  = menu.getByRole('option', {name: `Open, ${matches} matches`, exact: true}),
              open    = async wrapper => {
                  await wrapper.hover();
                  await wrapper.locator('.neo-grid-menu-trigger').click();
                  await expect(menu).toBeInViewport({ratio: 1});

                  const anchor = await wrapper.boundingBox(),
                        picker = await menu.boundingBox();

                  expect(picker.x).toBeLessThan(anchor.x + anchor.width);
                  expect(picker.x + picker.width).toBeGreaterThan(anchor.x)
              };

        // The check mark is the option's ::before. A clipped option still exposes its full accessible name.
        await open(state);
        const anchor = await state.boundingBox();
        expect(anchor.x < page.viewportSize().width / 2).toBe(dir === 'rtl');
        await expect(option).toBeInViewport({ratio: 1});
        await expect(option.locator('.neo-value-picker-count')).toBeInViewport({ratio: 1});
        await expect(option.locator('.neo-value-picker-count')).toHaveText(String(matches));
        await option.click();
        await expect.poll(count).toBe(matches);
        await menu.getByRole('button', {name: 'Clear'}).click();
        await expect.poll(count).toBe(issues.length);
        await page.keyboard.press('Escape');
        await expect(state.locator('.neo-grid-header-button')).toBeFocused();

        await open(state);
        await expect(option).toHaveAttribute('aria-selected', 'false');
        await page.keyboard.press('Escape');
        await open(header('Area'));
        await expect(menu).toHaveAccessibleName('Filter Area')
    })
}

test.describe('Grid issues showcase', () => {
    test.beforeEach(async ({page}) => {
        await page.setViewportSize({width: 1600, height: 900});
        await openShowcase(page);
        await expect(page.locator(`${GRID} .neo-grid-body .neo-grid-row`).first()).toBeVisible({timeout: 30000})
    });

    test('every row fits its tallest wrapped text, alike in all three bodies, in both themes', async ({page}) => {
        const verdict = async () => {
            const rows    = await readRows(page),
                  heights = rows.map(row => row.heights[0]);

            return {
                aligned: rows.every(row => row.heights.length === 3 && new Set(row.heights).size === 1),
                fits   : rows.every(row => row.heights[0] >= row.natural - 1),
                // A long summary or title makes its row taller than a one-line row
                varied : Math.max(...heights) > Math.min(...heights)
            }
        };

        await expect.poll(verdict, {timeout: 20000}).toEqual({aligned: true, fits: true, varied: true});

        await page.locator('.issues-theme-button').click();
        await expect(page.locator('.neo-examples-grid-issues')).toHaveClass(/neo-theme-neo-dark/);
        await expect.poll(verdict, {timeout: 20000}).toEqual({aligned: true, fits: true, varied: true})
    });

    test('fixed rows show each title and summary as one line, cut with an ellipsis (#19806)', async ({page}) => {
        const toggle = page.locator('.issues-toggle').getByText('Content-sized rows'),
              // Per visible Title/Summary cell: its distinct text lines, whether they sit inside the content box
              // vertically, and whether the text is cut
              cells  = () => page.evaluate(grid => [...document.querySelectorAll(
                  `${grid} .neo-grid-row .neo-grid-cell.issues-title, ${grid} .neo-grid-row .neo-grid-cell.issues-summary`
              )].filter(cell => {
                  const row = cell.closest('.neo-grid-row');
                  return row.style.display !== 'none' && row.dataset.recordId && !row.closest('.neo-grid-row-measure')
              }).map(cell => {
                  const range = document.createRange(), box = cell.getBoundingClientRect(), style = getComputedStyle(cell);
                  range.selectNodeContents(cell);
                  const lines = [...range.getClientRects()].filter(rect => rect.height > 0);
                  return {
                      lines : new Set(lines.map(rect => Math.round(rect.top))).size,
                      inside: lines.every(rect => rect.top >= box.top + parseFloat(style.paddingTop) - 1 &&
                                                  rect.bottom <= box.bottom - parseFloat(style.paddingBottom) + 1),
                      cut   : cell.scrollWidth > cell.clientWidth
                  }
              }), GRID),
              verdict = async () => {
                  const read = await cells();
                  return {oneLine: read.every(cell => cell.lines === 1), inside: read.every(cell => cell.inside), cut: read.some(cell => cell.cut)}
              };

        await toggle.click();
        await expect.poll(() => page.locator(`${GRID} .neo-grid-cell-text`).count()).toBe(0);
        await expect.poll(verdict).toEqual({oneLine: true, inside: true, cut: true});

        // Ticking it again restores the wrapped, measured text
        await toggle.click();
        await expect.poll(() => page.locator(`${GRID} .neo-grid-cell-text`).count()).toBeGreaterThan(0);
        expect((await cells()).some(cell => cell.lines > 1)).toBe(true)
    });

    test('the State menu filters by value and clears', async ({page}) => {
        const all     = [...new Set(issues.map(issue => issue.state))].sort(),
              closed  = issues.filter(issue => issue.state === 'Closed').length,
              menu    = page.locator('.neo-grid-column-menu'),
              wrapper = page.locator(`${GRID} .neo-grid-menu-wrapper`).filter({hasText: 'State'}),
              states  = async () => [...new Set((await readRows(page)).map(row => row.state))].sort();

        await expect.poll(states).toEqual(all);

        await wrapper.hover();
        await wrapper.locator('.neo-grid-menu-trigger').click();
        await expect(menu.locator('[role="option"]')).toHaveCount(all.length);
        await expect(menu.locator('[role="option"]').filter({hasText: 'Closed'})).toHaveAttribute('aria-label', `Closed, ${closed} matches`);

        await menu.locator('[role="option"]').filter({hasText: 'Closed'}).click();
        await expect.poll(states).toEqual(['Closed']);

        await menu.getByRole('button', {name: 'Clear'}).click();
        await expect.poll(states).toEqual(all)
    });

    test('the first filter and the last unchecked leave the header and the open menu in place (#19953)', async ({page}) => {
        const menu    = page.locator('.neo-grid-column-menu'),
              summary = page.locator(`${GRID} .neo-grid-filter-summary`),
              wrapper = page.locator(`${GRID} .neo-grid-menu-wrapper`).filter({hasText: 'State'}),
              option  = menu.locator('[role="option"]').filter({hasText: 'Closed'}),
              shift   = async before => {
                  const header = await wrapper.boundingBox(), item = await option.boundingBox();
                  return Math.max(Math.abs(header.y - before.header), Math.abs(item.y - before.option))
              };

        await wrapper.hover();
        await wrapper.locator('.neo-grid-menu-trigger').click();
        await expect(option).toBeVisible();
        const before = {header: (await wrapper.boundingBox()).y, option: (await option.boundingBox()).y};

        // The pointer stays on the value it just checked: the summary joins the search controls' row
        await option.click();
        await expect(summary).toContainText('State: Closed');
        expect(await shift(before)).toBeLessThan(1);

        await option.click();
        await expect(summary).toBeHidden();
        expect(await shift(before)).toBeLessThan(1)
    });

    test('a filtered locked column keeps its header marked while its menu is closed (#19793)', async ({page}) => {
        const menu    = page.locator('.neo-grid-column-menu'),
              wrapper = page.locator(`${GRID} .neo-grid-menu-wrapper`).filter({hasText: 'State'}),
              header  = wrapper.locator('.neo-grid-header-button'),
              trigger = wrapper.locator('.neo-grid-menu-trigger'),
              opacity = () => trigger.evaluate(node => getComputedStyle(node).opacity),
              // Off the headers with nothing focused, so only the filtered state may keep the trigger shown
              away    = async () => {
                  await page.mouse.move(800, 880);
                  await page.evaluate(() => document.activeElement?.blur());
                  expect(await wrapper.evaluate(node => node.matches(':hover, :focus-within'))).toBe(false)
              };

        // State is locked at the end, so its header lives outside the centre toolbar
        await expect(header).toHaveClass(/neo-locked-end/);
        await wrapper.hover();
        await trigger.click();
        await menu.locator('[role="option"]').filter({hasText: 'Closed'}).click();
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await away();
        await expect(header).toHaveClass(/neo-grid-column-filtered/);
        await expect(trigger).toHaveAttribute('aria-label', 'Filter State, active');
        await expect(trigger).toHaveText('▾');
        await expect.poll(opacity).toBe('1');

        await wrapper.hover();
        await trigger.click();
        await menu.getByRole('button', {name: 'Clear'}).click();
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await away();
        await expect(header).not.toHaveClass(/neo-grid-column-filtered/);
        await expect(trigger).toHaveAttribute('aria-label', 'Filter State');
        await expect.poll(opacity).toBe('0')
    });

    test('Escape still closes the value menu after Clear has taken its own button away', async ({page}) => {
        const menu    = page.locator('.neo-grid-column-menu'),
              wrapper = page.locator(`${GRID} .neo-grid-menu-wrapper`).filter({hasText: 'State'}),
              trigger = wrapper.locator('.neo-grid-menu-trigger'),
              clear   = menu.getByRole('button', {name: 'Clear'});

        await wrapper.hover();
        await trigger.click();
        await menu.locator('[role="option"]').filter({hasText: 'Closed'}).click();
        await clear.click();
        // A person's pause: the emptied selection hides the button that holds focus before the next key
        await expect(clear).toHaveCount(0);
        await expect.poll(() => menu.evaluate(node => node.contains(document.activeElement)),
            {message: 'focus stays inside the menu'}).toBe(true);
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden()
    });

    test('a right-click on the header arrow keeps the browser menu closed and opens the value menu (#19952)', async ({page}) => {
        const menu    = page.locator('.neo-grid-column-menu'),
              wrapper = page.locator(`${GRID} .neo-grid-menu-wrapper`).filter({hasText: 'State'}),
              trigger = wrapper.locator('.neo-grid-menu-trigger');

        // The browser's own menu is the one to keep away: it shows up unless the arrow's contextmenu event is
        // default-prevented, which the framework only does for paths carrying a registered target class.
        await page.evaluate(() => {
            window.__arrowContext = null;
            document.addEventListener('contextmenu', event => queueMicrotask(() => {
                window.__arrowContext = {prevented: event.defaultPrevented, trusted: event.isTrusted}
            }), {once: true})
        });

        await trigger.click({button: 'right'});

        await expect.poll(() => page.evaluate(() => window.__arrowContext)).toEqual({prevented: true, trusted: true});
        await expect(menu).toBeVisible()
    });

    test('only the sorted header announces its direction, through aria-sort (#19913, #20188)', async ({page}) => {
        const header = name => page.locator(GRID).getByRole('columnheader', {name, exact: true}),
              sorted = page.locator(`${GRID} [aria-sort]`);

        // The showcase opens sorted by # descending
        await expect(header('#')).toHaveAttribute('aria-sort', 'descending');
        await expect(sorted).toHaveCount(1);

        await header('Title').click();

        await expect(header('Title')).toHaveAttribute('aria-sort', 'ascending');
        await expect(header('#')).not.toHaveAttribute('aria-sort');
        await expect(sorted).toHaveCount(1);

        // State has a column menu, so its wrapper is the columnheader and its sort button sits inside it
        await header('State').locator('.neo-grid-header-button').click();

        await expect(header('State')).toHaveAttribute('aria-sort', 'ascending');
        await expect(header('Title')).not.toHaveAttribute('aria-sort');
        await expect(sorted).toHaveCount(1)
    });

    test('assistive technology reads one row per record across the locked regions, with the search toolbar outside the grid and menu triggers inside their column headers (#20187, #20188)', async ({page}) => {
        // The menu plugin loads lazily (`grid.header.Button#afterSetColumnMenu`), so its triggers can land after the rows
        await expect(page.locator(`${GRID} .neo-grid-menu-trigger`)).toHaveCount(4, {timeout: 20000});

        // Chromium's own accessibility tree, which applies aria-owns: the DOM holds one row per region and record
        const cdp           = await page.context().newCDPSession(page),
              {nodes}       = await cdp.send('Accessibility.getFullAXTree'),
              byId          = new Map(nodes.map(node => [node.nodeId, node])),
              role          = node => node.ignored ? null : node.role?.value,
              name          = node => node.name?.value,
              cells         = ['cell', 'columnheader', 'gridcell'],
              rows          = [],
              columnMenus   = [],
              strayControls = [];

        // A row's cells in reading order, reached through ignored and generic nodes but never through another row
        const cellsOf = (node, found = []) => {
            (node.childIds || []).map(id => byId.get(id)).filter(Boolean).forEach(child => {
                if (cells.includes(role(child))) {
                    found.push(role(child))
                } else if (role(child) !== 'row') {
                    cellsOf(child, found)
                }
            });

            return found
        };

        const walk = (node, insideCell = false, columnHeaderName = null) => {
            (node.childIds || []).map(id => byId.get(id)).filter(Boolean).forEach(child => {
                const childRole = role(child),
                      inCell    = insideCell || cells.includes(childRole),
                      header    = childRole === 'columnheader' ? name(child) : columnHeaderName;

                if (childRole === 'row') {
                    rows.push(cellsOf(child))
                }

                if ((childRole === 'button' || childRole === 'textbox') && !inCell) {
                    strayControls.push({name: name(child), role: childRole})
                }

                if (childRole === 'button' && header && name(child)?.startsWith('Filter ')) {
                    columnMenus.push({header, trigger: name(child)})
                }

                walk(child, inCell, header)
            })
        };

        const controlsOf = (node, found = []) => {
            (node?.childIds || []).map(id => byId.get(id)).filter(Boolean).forEach(child => {
                const childRole = role(child);

                if (childRole === 'button' || childRole === 'textbox') {
                    found.push({name: name(child), role: childRole})
                }

                controlsOf(child, found)
            });

            return found
        };

        const gridNode       = nodes.find(node => role(node) === 'grid'),
              gridSiblings   = (byId.get(gridNode.parentId)?.childIds || []).map(id => byId.get(id)).filter(node => node && node !== gridNode),
              toolbarSibling = gridSiblings[0];

        walk(gridNode);
        await cdp.detach();

        // One header row with all eight column headers, then one row of eight cells per issue
        expect(rows.length).toBe(1 + issues.length);
        expect(rows[0]).toEqual(Array(8).fill('columnheader'));
        rows.slice(1).forEach(row => expect(row).toEqual(Array(8).fill('gridcell')));

        // AC-1: no textbox or button inside the grid sits outside a cell or column header, and the search toolbar is a sibling of the grid
        expect(strayControls).toEqual([]);
        expect(controlsOf(toolbarSibling)).toEqual([
            {name: 'Search records', role: 'textbox'},
            {name: 'Grid columns',   role: 'button'},
            {name: 'Match case',     role: 'button'},
            {name: 'Columns',        role: 'button'}
        ]);

        // AC-2: each header menu trigger sits inside its columnheader
        expect(columnMenus).toEqual([
            {header: 'Type',   trigger: 'Filter Type'},
            {header: 'Area',   trigger: 'Filter Area'},
            {header: 'Author', trigger: 'Filter Author'},
            {header: 'State',  trigger: 'Filter State'}
        ])
    });

    test('the filter list draws its focus ring inside the row and its rows on the menu surface, in both themes (#19928)', async ({page}) => {
        const menu    = page.locator('.neo-grid-column-menu'),
              wrapper = page.locator(`${GRID} .neo-grid-menu-wrapper`).filter({hasText: 'State'}),
              // Each theme reports its own reading, so a failure in neo-light still shows neo-dark's
              soft    = expect.configure({soft: true}),
              // The list scrolls, so a ring reaching outside its row is clipped at the sides only, and a row that
              // paints its own colour shows as a band on the menu
              read    = () => menu.evaluate(node => {
                  const active = node.querySelector('.neo-list-item.neo-navigator-active-item'),
                        plain  = node.querySelector('.neo-list-item:not([aria-selected="true"]):not(.neo-navigator-active-item)'),
                        ring   = getComputedStyle(active),
                        paint  = item => {
                            for (let element = item; element; element = element.parentElement) {
                                const color = getComputedStyle(element).backgroundColor;
                                if (color !== 'rgba(0, 0, 0, 0)') return color
                            }
                            return null
                        };

                  return {
                      ringInside  : parseFloat(ring.outlineOffset) <= -parseFloat(ring.outlineWidth),
                      rowOnSurface: paint(plain) === getComputedStyle(node).backgroundColor
                  }
              }),
              pick    = async state => {
                  await wrapper.hover();
                  await wrapper.locator('.neo-grid-menu-trigger').click();
                  await menu.locator('[role="option"]').filter({hasText: state}).click();
                  await expect(menu.locator('.neo-navigator-active-item')).toHaveText(new RegExp(state))
              };

        await pick('Closed');
        await soft.poll(read).toEqual({ringInside: true, rowOnSurface: true});

        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await page.locator('.issues-theme-button').click();
        await expect(page.locator('.neo-examples-grid-issues')).toHaveClass(/neo-theme-neo-dark/);

        await pick('Duplicate');
        await soft.poll(read).toEqual({ringInside: true, rowOnSurface: true})
    });

    test('a header focused outside the centre clip brings its column along (#19955)', async ({page}) => {
        // At this width the centre region overflows while staying above the 760 px mobile lock breakpoint
        await page.setViewportSize({width: 900, height: 600});

        const trigger = page.locator(`${GRID} .neo-grid-menu-wrapper`).filter({hasText: 'Area'}).locator('.neo-grid-menu-trigger'),
              read    = () => page.evaluate(grid => {
                  const header = [...document.querySelectorAll(`${grid} .neo-grid-header-button`)].find(node => node.textContent.trim() === 'Area'),
                        cell   = [...document.querySelectorAll(`${grid} .neo-grid-row [data-field="area"]`)]
                            .find(node => !node.closest('.neo-grid-row-measure') && node.getBoundingClientRect().width > 0),
                        toolbar   = header.closest('.neo-grid-header-toolbar'),
                        scrollbar = document.querySelector(`${grid} .neo-grid-horizontal-scrollbar`);

                  return {
                      // The header stays over its own cells, and the focus did move the centre header
                      aligned : Math.abs(header.getBoundingClientRect().left - cell.getBoundingClientRect().left) <= 1,
                      scrolled: toolbar.scrollLeft > 0,
                      synced  : toolbar.scrollLeft === scrollbar.scrollLeft
                  }
              }, GRID);

        await trigger.focus();
        await expect.poll(read).toEqual({aligned: true, scrolled: true, synced: true})
    });

    test('a header that loses its overflow for a moment leaves the grid scrolled (#19977)', async ({page}) => {
        const {scrollbar} = await scrollToEnd(page);

        // The header's items leave the flow for two frames, as a column drop's restore takes them out: the browser
        // clamps the header, and the clamp's scroll event follows
        const clamped = await page.evaluate(async ([grid, toolbarOf]) => {
            const toolbar = eval(toolbarOf)(grid),
                  frame   = () => new Promise(resolve => requestAnimationFrame(resolve));

            [...toolbar.children].forEach(child => {child.style.display = 'none'});
            const value = toolbar.scrollLeft;
            await frame();
            await frame();
            [...toolbar.children].forEach(child => {child.style.display = ''});
            return value
        }, [GRID, centreToolbarOf.toString()]);

        expect(clamped, 'the header clamped').toBe(0);
        await page.waitForTimeout(200);
        expect((await readHorizontal(page)).scrollbar, 'the clamp leaves the grid where it was').toBe(scrollbar)
    });

    test('a header that shrinks under its position follows the scrollbar that moved since (#21758)', async ({page}) => {
        await scrollToEnd(page);

        // A zoom out's order: the header's content shrinks and layout clamps it inside its range, the scrollbar moves to
        // a position the shrunk header still holds, and the clamp's scroll event arrives before the scrollbar's. The
        // browser queues both; dispatching the header's here pins that order
        const sent = await page.evaluate(async ([grid, toolbarOf]) => {
            const toolbar   = eval(toolbarOf)(grid),
                  scrollbar = document.querySelector(`${grid} .neo-grid-horizontal-scrollbar`),
                  last      = toolbar.lastElementChild,
                  frame     = () => new Promise(resolve => requestAnimationFrame(resolve));

            last.style.display = 'none';
            const clamped = toolbar.scrollLeft, value = Math.floor(clamped / 2);
            scrollbar.scrollLeft = value;
            toolbar.dispatchEvent(new Event('scroll'));
            await frame();
            await frame();
            last.style.display = '';
            return {clamped, value}
        }, [GRID, centreToolbarOf.toString()]);

        expect(sent.clamped, 'the header clamped inside its range').toBeGreaterThan(0);
        await expect.poll(() => readHorizontal(page)).toEqual({header: sent.value, scrollbar: sent.value})
    });

    test('a value picked before the menu\'s search focus lands keeps its focus (#19961)', async ({page}) => {
        const menu    = page.locator('.neo-grid-column-menu'),
              wrapper = page.locator(`${GRID} .neo-grid-menu-wrapper`).filter({hasText: 'State'}),
              option  = menu.locator('[role="option"]').filter({hasText: 'Closed'}),
              open    = async () => {
                  await wrapper.hover();
                  await wrapper.locator('.neo-grid-menu-trigger').click();
                  await expect(option).toBeVisible()
              };

        // Without a pick, the search field takes focus
        await open();
        await expect(menu.getByLabel('Search values')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();

        // Hold the menu's focus calls on the main thread, so the pick lands first, as it does behind a busy worker
        await page.evaluate(() => {
            const DomAccess = Neo.main.DomAccess, focus = DomAccess.focus;
            window.heldFocus = [];
            DomAccess.focus = function(data) {
                if (document.getElementById(data.id)?.closest('.neo-grid-column-menu')) {
                    return new Promise(resolve => window.heldFocus.push(() => resolve(focus.call(this, data))))
                }
                return focus.call(this, data)
            }
        });

        await open();
        await option.click();
        await expect(menu.locator('.neo-navigator-active-item')).toHaveText(/Closed/);
        await expect.poll(() => page.evaluate(() => window.heldFocus.length)).toBeGreaterThan(0);

        // A release runs the held focus synchronously, so what follows reads the state after it landed
        await page.evaluate(() => window.heldFocus.forEach(release => release()));
        await expect(menu.getByLabel('Search values')).not.toBeFocused();
        await expect(menu.locator('.neo-navigator-active-item')).toHaveText(/Closed/)
    });

    test('a menu closed while its surface update is in flight keeps its value navigation when reopened (#19966)', async ({page}) => {
        const menu    = page.locator('.neo-grid-column-menu'),
              wrapper = page.locator(`${GRID} .neo-grid-menu-wrapper`).filter({hasText: 'State'}),
              option  = menu.locator('[role="option"]').filter({hasText: 'Duplicate'}),
              worker  = await appWorker(page),
              open    = async () => {
                  await wrapper.hover();
                  await wrapper.locator('.neo-grid-menu-trigger').click();
                  await expect(option).toBeVisible()
              };

        await open();

        // The surface's update leaves for the VDom worker and the menu closes before it lands, as an Escape can
        // right after a pick
        await worker.evaluate(() => {
            const plugin = Neo.manager.Component.items
                      .find(item => item.dataField === 'state' && item.getPlugin?.('plugin-grid-header-menu')?.surface)
                      .getPlugin('plugin-grid-header-menu'),
                  helper = Neo.vdom.Helper,
                  send   = helper.updateBatch;

            helper.updateBatch = function(data) {
                const flight = send.call(this, data);

                if (data.updates[plugin.surface.id]) {
                    helper.updateBatch = send;
                    plugin.close(false)
                }

                return flight
            };

            plugin.surface.update()
        });
        await expect(menu).toBeHidden();

        await open();
        await option.click();
        await expect(menu.locator('.neo-navigator-active-item')).toHaveText(/Duplicate/)
    })
});

// Los Angeles reads a UTC midnight as the previous evening. UTC is the positive control: there the day holds either way.
for (const timezoneId of ['America/Los_Angeles', 'UTC']) test.describe(`Grid issues showcase in ${timezoneId}`, () => {
    test.use({timezoneId});

    test('the snapshot\'s days read as their calendar days', async ({page}) => {
        const days   = issues.map(issue => issue.created).sort(),
              newest = issues.reduce((a, b) => b.id > a.id ? b : a),
              day    = new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'}),
              range  = new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'});

        await openShowcase(page);

        await expect(page.locator('.issues-heading-subtitle')).toHaveText(
            `${issues.length} issues opened from ${range.format(new Date(days[0]))} to ${range.format(new Date(days[days.length - 1]))}`,
            {timeout: 30000}
        );
        // A row's `data-record-id` is the record's internal id, so the issue number finds it through its `#` cell
        await expect.poll(() => page.evaluate(({grid, id}) => {
            const idCell   = [...document.querySelectorAll(`${grid} [data-field="id"]`)].find(cell => cell.textContent.trim() === id),
                  recordId = idCell?.closest('.neo-grid-row').dataset.recordId;

            return recordId && document.querySelector(`${grid} .neo-grid-row[data-record-id="${recordId}"] [data-field="created"]`)?.textContent.trim()
        }, {grid: GRID, id: String(newest.id)})).toBe(day.format(new Date(newest.created)))
    })
});

test.describe('Grid issues showcase on mobile', () => {
    test('unlocks Title and State on 390px viewports and restores desktop locking on resize (#23673)', async ({page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await openShowcase(page);
        await expect(page.locator(`${GRID} .neo-grid-row`).first()).toBeVisible({timeout: 30000});

        const readRegions = () => page.evaluate(grid => {
            const root   = document.querySelector(grid),
                  bodies = [...root.querySelectorAll('.neo-grid-body')],
                  center = bodies.find(body => !body.querySelector('.neo-grid-cell.neo-locked-start, .neo-grid-cell.neo-locked-end'));

            return {
                bodyCount  : bodies.length,
                centerWidth: Math.round(center?.getBoundingClientRect().width ?? 0),
                lockedEnd  : [...root.querySelectorAll('.neo-grid-header-button.neo-locked-end')].map(b => b.textContent.trim()),
                lockedStart: [...root.querySelectorAll('.neo-grid-header-button.neo-locked-start')].map(b => b.textContent.trim())
            }
        }, GRID);

        await expect.poll(readRegions, {timeout: 15000}).toEqual({
            bodyCount  : 2,
            centerWidth: expect.any(Number),
            lockedEnd  : [],
            lockedStart: ['#']
        });
        expect((await readRegions()).centerWidth).toBeGreaterThanOrEqual(240);

        const headerRect = label => page.evaluate(({grid, label}) => {
            const btn  = [...document.querySelectorAll(`${grid} .neo-grid-header-button`)].find(b => b.textContent.trim() === label),
                  rect = btn?.getBoundingClientRect();

            return rect ? {left: Math.round(rect.left), right: Math.round(rect.right)} : null
        }, {grid: GRID, label});

        // Scrolling the center region on a 390px phone reaches Summary and State within the viewport
        await page.evaluate(grid => {
            const sb = document.querySelector(`${grid} .neo-grid-horizontal-scrollbar`);
            sb.scrollLeft = 270
        }, GRID);
        await expect.poll(async () => {
            const rect = await headerRect('Summary');
            return Boolean(rect && rect.left >= 70 && rect.left < 390)
        }).toBe(true);

        await page.evaluate(grid => {
            const sb = document.querySelector(`${grid} .neo-grid-horizontal-scrollbar`);
            sb.scrollLeft = sb.scrollWidth
        }, GRID);
        await expect.poll(async () => {
            const rect = await headerRect('State');
            return Boolean(rect && rect.left >= 70 && rect.right <= 390)
        }).toBe(true);

        // Widening back above 760px restores the three-region desktop layout
        await page.setViewportSize({width: 1600, height: 900});
        await expect.poll(readRegions, {timeout: 15000}).toEqual({
            bodyCount  : 3,
            centerWidth: expect.any(Number),
            lockedEnd  : ['State'],
            lockedStart: ['#', 'Title']
        })
    })
});
