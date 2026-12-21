import {contrastRatio, parseColor} from '../../../../buildScripts/util/check-theme-palette.mjs';
import {test, expect}              from '../../fixtures.mjs';

/**
 * @summary Measures actual Board paint, including computed OKLCH values in the shared palettes.
 * @param {String} foreground
 * @param {String} background
 * @returns {Number}
 */
function paintContrast(foreground, background) {
    const ink  = parseColor(foreground),
          fill = parseColor(background);

    expect(ink, `measurable foreground: ${foreground}`).toBeTruthy();
    expect(fill, `measurable background: ${background}`).toBeTruthy();

    return contrastRatio(ink.rgba.slice(0, 3), fill.rgba.slice(0, 3))
}

/**
 * @summary The board's basic example: one seeded store of 40 cards behind a board and a table.
 *
 * The board is driven through the store itself. `onPipelinePush` is the store's push-update path, which is
 * `record.set` on the keyed record; `add` and `remove` create and destroy records. A card's DOM element carries a mark
 * set from the page before a move, so the witness can tell a moved node from a recreated one even though the id scheme
 * (`<board>__card__<key>`) would give a recreated card the same id.
 *
 * Run: npm run test-e2e -- test/playwright/e2e/board/BasicNL.spec.mjs
 */
const
    COUNTS   = {backlog: 12, ready: 10, 'in-progress': 6, review: 2, done: 10},
    STATUSES = Object.keys(COUNTS),
    asArray  = value => Array.isArray(value) ? value : value ? [value] : [],
    firstId  = async (app, className) => asArray(await app.findInstances({className}, ['id']))[0]?.id,
    // Keep the original nodes so a replacement cannot satisfy the motion witness.
    recordColumnFrames = (page, ids) => page.evaluateHandle(columnIds => {
        const columns = columnIds.map(id => {
                  const element = document.getElementById(id);
                  return [element, element.querySelector('.neo-board-column-header'), element.querySelector('.neo-board-card')]
              }),
              witness = {ending: false, frames: []};
        let frameId;

        const sample = () => {
            witness.frames.push({
                ending : witness.ending,
                columns: columns.map(([element, header, card]) => ({
                    x        : element.getBoundingClientRect().x,
                    headerX  : header.getBoundingClientRect().x,
                    cardX    : card.getBoundingClientRect().x,
                    connected: element.isConnected && header.isConnected && card.isConnected,
                    visible  : getComputedStyle(element).visibility === 'visible'
                }))
            });
            frameId = requestAnimationFrame(sample)
        };

        witness.finish = async () => {
            await new Promise(resolve => requestAnimationFrame(resolve));
            cancelAnimationFrame(frameId);
            return witness.frames
        };

        sample();
        return witness
    }, ids),
    seedSliced = async (app, boardId, storeId, perColumn, budget) => {
        const records = STATUSES.flatMap(status => Array.from({length: perColumn}, (_, i) => ({
            id         : `${status}-${i}`,
            status,
            order      : i * 1000,
            title      : `${status} task ${i}`,
            description: 'Short task',
            tags       : [],
            assignees  : []
        })));

        await app.callMethod(storeId, 'setData', [records]);

        for (const status of STATUSES) {
            await app.setProperties(`${boardId}__col__${status}`, {maxRenderedCards: budget, overscan: 0})
        }
    },
    // Opens the example and binds the Neural Link to it, with readers bound to its board
    open    = async (page, neuralLink, theme) => {
        await page.goto(`/examples/board/basic/index.html${theme ? `?theme=${theme}` : ''}`);
        await page.locator('.neo-board-card').first().waitFor({timeout: 30000});

        const app     = await neuralLink.connectToApp('BoardBasic'),
              boardId = await firstId(app, 'Neo.board.Container'),
              gridId  = await firstId(app, 'Neo.grid.Container'),
              storeId = await firstId(app, 'Neo.examples.board.basic.MainStore');

        return {
            app,
            boardId,
            gridId,
            storeId,
            badge   : status => page.locator(`[id="${boardId}__col__${status}"] .neo-board-column-count`),
            column  : status => page.locator(`[id="${boardId}__col__${status}"]`),
            records : status => app.callMethod(boardId, 'getColumnRecords', [status]),
            domOrder: status => page.locator(`[id="${boardId}__col__${status}"] .neo-board-card`)
                .evaluateAll(cards => cards.map(card => card.id)),
            push    : data => app.callMethod(storeId, 'onPipelinePush', [data])
        }
    },
    // Seeds windows of 20 cards, taller than a column's viewport, and rests Ready at its end. The window moves with the
    // scroll and can re-measure its stride, so the end is read once it holds still.
    readyAtEnd = async (page, {app, boardId, column, domOrder, storeId}) => {
        const body   = column('ready').locator('.neo-board-column-body'),
              scroll = () => body.evaluate(el => Math.round(el.scrollTop));

        await seedSliced(app, boardId, storeId, 60, 20);
        await expect.poll(async () => (await domOrder('ready')).length, {message: 'Ready windows its 60 cards'}).toBeLessThan(60);
        await expect.poll(async () => {
            const before = await body.evaluate(el => { el.scrollTop = el.scrollHeight; return Math.round(el.scrollTop) });
            await page.waitForTimeout(250);
            return before > 0 && before === await scroll()
        }, {message: 'Ready rests at its end'}).toBe(true);
        await expect(page.locator(`[id="${boardId}__card__ready-59"]`), 'the end renders the last card').toBeVisible();

        return {body, scroll}
    };

test.describe('Board, basic example: one store, two views', () => {
    test.setTimeout(120000);
    test.use({viewport: {height: 1080, width: 1920}});

    test('the five columns render the seeded counts, in-progress over its WIP limit and review under it', async ({page, neuralLink}) => {
        const {boardId, storeId, app, badge, column, domOrder, records} = await open(page, neuralLink);

        expect(boardId, 'the board exists').toBeTruthy();
        expect(await app.callMethod(storeId, 'getCount', [])).toBe(40);

        for (const [status, count] of Object.entries(COUNTS)) {
            const columnRecords = await records(status);

            expect(columnRecords, `${status}: the column holds its status's records`).toHaveLength(count);
            expect(await domOrder(status), `${status}: the DOM order is getColumnRecords' order`)
                .toEqual(columnRecords.map(record => `${boardId}__card__${record.id}`))
        }

        await expect(column('in-progress')).toHaveClass(/neo-board-column-wip-exceeded/);
        await expect(badge('in-progress')).toHaveText('6/5');
        await expect(column('review')).not.toHaveClass(/neo-board-column-wip-exceeded/);
        await expect(badge('review')).toHaveText('2/3')
    });

    test('opens in the dark theme on a system that prefers dark, unless ?theme= names another', async ({page}) => {
        const url   = '/examples/board/basic/index.html',
              theme = () => page.locator('.board-example').evaluate(node => [...node.classList].find(cls => cls.startsWith('neo-theme-')));

        await page.emulateMedia({colorScheme: 'light'});
        await page.goto(url);
        await expect.poll(theme, 'a light system gets the first configured theme').toBe('neo-theme-neo-light');

        await page.emulateMedia({colorScheme: 'dark'});
        await page.goto(url);
        await expect.poll(theme, 'a dark system gets the dark theme').toBe('neo-theme-neo-dark');

        await page.goto(`${url}?theme=neo-theme-light`);
        await expect.poll(theme, '?theme= wins over the system').toBe('neo-theme-light')
    });

    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`a card dragged to another column moves its record, and the table on the same store shows the new status (${theme})`, async ({page, neuralLink}, testInfo) => {
            const {app, boardId, gridId, storeId, domOrder, records} = await open(page, neuralLink, theme),
                  cardId                                             = `${boardId}__card__1`,
                  row                                                = page.locator(`[id="${gridId}"]`).getByRole('row').filter({hasText: 'Design the login form'});

            expect((await app.getComponent(boardId, ['store.id']))['store.id'], 'the board binds the store').toBe(storeId);
            expect((await app.getComponent(gridId, ['store.id']))['store.id'], 'the table binds the same instance').toBe(storeId);
            expect((await records('backlog')).map(record => record.id), 'card 1 starts in the backlog').toContain(1);
            await expect(row).toContainText('Backlog');

            await page.locator(`[id="${cardId}"]`).evaluate(node => {node.dataset.witness = 'moved'});

            // A real pointer drag: the board's zone commits the drop through its single writer
            const from = await page.locator(`[id="${cardId}"]`).boundingBox(),
                  to   = await page.locator(`[id="${boardId}__col__ready"]`).boundingBox();

            await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
            await page.mouse.down();
            await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, {steps: 4});
            await page.mouse.move(to.x + to.width / 2, to.y + 120, {steps: 16});
            await page.mouse.up();

            // The drop commits after the zone restores the dragged node, so the record is the truth to wait on
            await expect.poll(async () => (await records('ready')).some(record => record.id === 1), {message: 'card 1 is a Ready record'}).toBe(true);
            await expect.poll(() => domOrder('ready'), {message: 'the board projects it into Ready'}).toContain(cardId);
            await expect(page.locator(`[id="${cardId}"]`), 'the same DOM node, moved').toHaveAttribute('data-witness', 'moved');
            expect(await app.callMethod(storeId, 'getCount', []), 'a move adds no record').toBe(40);
            await expect(row, 'the table row of the same record shows the new status').toContainText('Ready');

            await testInfo.attach(`board-basic-${theme}`, {body: await page.screenshot(), contentType: 'image/png'})
        })
    }

    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`a column dragged by its header carries its cards, leaves its slot empty and moves once (${theme})`, async ({page, neuralLink}, testInfo) => {
            const {boardId, column, domOrder, records} = await open(page, neuralLink, theme),
                  proxy                                = page.locator('.neo-dragproxy'),
                  order                                = () => page.locator(`[id^="${boardId}__col__"]`).evaluateAll((nodes, prefix) =>
                      nodes.map(node => node.id.slice(prefix.length)).filter(status => !status.includes('_')), `${boardId}__col__`),
                  cards  = await domOrder('ready'),
                  from   = await page.locator(`[id="${boardId}__col__ready"] .neo-board-column-header`).boundingBox(),
                  to     = await column('in-progress').boundingBox(),
                  y      = from.y + from.height / 2;

            expect(await order(), 'the seeded column order').toEqual(STATUSES);

            await page.mouse.move(from.x + 24, y);
            await page.mouse.down();
            await page.mouse.move(from.x + 44, y, {steps: 4});

            await expect(proxy.locator('.neo-board-column-header'), 'the proxy carries the header').toHaveCount(1);
            await expect(proxy.locator('.neo-board-card'), 'and every card the column renders').toHaveCount(cards.length);
            await expect(proxy.locator(`[id^="${boardId}__card__"]`), 'as copies, never the live card nodes').toHaveCount(0);
            await expect(column('ready'), 'the slot stays empty while the column is carried').toHaveCSS('visibility', 'hidden');

            const slot = await column('ready').boundingBox();

            expect((await proxy.boundingBox()).width, 'the proxy is as wide as the slot').toBe(slot.width);
            expect((await proxy.locator('.neo-board-column').boundingBox()).width, 'and the carried column fills it').toBe(slot.width);

            const neighbor = column('in-progress'),
                  witness  = await recordColumnFrames(page, [`${boardId}__col__in-progress`, `${boardId}__col__ready`]);

            await expect(neighbor).toHaveCSS('position', 'absolute');
            // Column.css reads var(--neo-duration-base) (200ms in theme-neo); extend it on the board and swap in one move
            // so CI stalls do not outlast the transition while keeping the production CSS rule in the loop.
            await page.evaluate(id => document.getElementById(id).style.setProperty('--neo-duration-base', '800ms'), boardId);

            try {
                await page.mouse.move(to.x + to.width / 2 + 24, y);
                await expect.poll(async () => (await neighbor.boundingBox()).x, {message: 'the neighbor settles into the preview slot'})
                    .toBeCloseTo(slot.x, 0);
            } finally {
                await page.evaluate(id => document.getElementById(id)?.style.removeProperty('--neo-duration-base'), boardId)
            }
            expect((await proxy.boundingBox()).y, 'a level pointer keeps the column level with its slot').toBe(slot.y);

            const frame = testInfo.outputPath(`board-column-drag-${theme}.png`);
            await page.screenshot({path: frame});
            await testInfo.attach(`board-column-drag-${theme}`, {path: frame, contentType: 'image/png'});
            await witness.evaluate(trace => {trace.ending = true});
            await page.mouse.up();

            await expect.poll(order, {message: 'one move: Ready lands after In Progress'}).toEqual(['backlog', 'in-progress', 'ready', 'review', 'done']);
            await expect(column('ready')).not.toHaveCSS('visibility', 'hidden');
            await expect(proxy).toHaveCount(0);
            const frames       = await witness.evaluate(trace => trace.finish()),
                  initial      = frames[0].columns[0],
                  movingFrames = frames.filter(sample => !sample.ending)
                      .map(sample => sample.columns[0]).filter(({x}) => x > slot.x + 1 && x < to.x - 1),
                  visibleDrop  = frames.filter(sample => sample.ending && sample.columns[1].visible);

            await witness.dispose();
            expect(movingFrames.length, 'the neighbor paints intermediate positions between its original and preview slots').toBeGreaterThan(0);
            for (const sample of movingFrames) {
                expect(sample.connected, 'the original column, header and card are still mounted').toBe(true);
                expect(sample.headerX - sample.x).toBeCloseTo(initial.headerX - initial.x, 0);
                expect(sample.cardX - sample.x).toBeCloseTo(initial.cardX - initial.x, 0)
            }
            expect(visibleDrop.length, 'the trace includes the restored column').toBeGreaterThan(0);
            for (const {columns: [, ready]} of visibleDrop) {
                expect(ready.x, 'the restored column appears only in the committed slot').toBeCloseTo(to.x, 0)
            }
            expect(await page.evaluate(id => Neo.main.addon.DragDrop.zoneRegistrations[id] ?? null, `${boardId}__col__ready`),
                'the zone registry stays keyed on headers, so card drags inside the column keep their zone').toBeNull();
            expect(await domOrder('ready'), 'the moved column keeps its cards').toEqual(cards);

            // A card drag inside the moved column must still reach the card zone, not the column zone
            const moved = (await records('ready'))[0].id,
                  card  = await page.locator(`[id="${boardId}__card__${moved}"]`).boundingBox(),
                  into  = await column('review').boundingBox();

            await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2);
            await page.mouse.down();
            await page.mouse.move(card.x + card.width / 2 + 20, card.y + card.height / 2, {steps: 4});
            await page.mouse.move(into.x + into.width / 2, into.y + 120, {steps: 16});
            await page.mouse.up();

            await expect.poll(async () => (await records('review')).some(record => record.id === moved),
                {message: 'a card dragged out of the moved column lands in Review'}).toBe(true)
        })
    }

    test('reduced column drag motion snaps around a locked column and Escape restores the slots', async ({page, neuralLink}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});

        const {app, boardId, column, domOrder} = await open(page, neuralLink),
              locked                           = column('in-progress'),
              review                           = column('review'),
              ready                            = column('ready'),
              header                           = ready.locator('.neo-board-column-header'),
              proxy                            = page.locator('.neo-dragproxy');

        await app.setProperties(`${boardId}__col__in-progress`, {locked: true});
        await expect(locked.locator('.neo-board-column-header')).toHaveAttribute('aria-disabled', 'true');

        const from    = await header.boundingBox(),
              to      = await review.boundingBox(),
              start   = await ready.boundingBox(),
              lockedX = (await locked.boundingBox()).x,
              cards   = await domOrder('ready'),
              y       = from.y + from.height / 2;

        await page.mouse.move(from.x + 24, y);
        await page.mouse.down();
        await page.mouse.move(from.x + 44, y, {steps: 4});
        await expect(proxy.locator('.neo-board-column-header')).toHaveCount(1);
        await expect(ready).toHaveCSS('visibility', 'hidden');

        const witness = await recordColumnFrames(page, ['review', 'in-progress', 'ready'].map(status => `${boardId}__col__${status}`));

        await page.mouse.move(to.x + to.width / 2 + 24, y, {steps: 16});
        await expect.poll(async () => (await review.boundingBox()).x, {message: 'Review snaps into the preview slot'})
            .toBeCloseTo(start.x, 0);
        await expect(review).toHaveCSS('transition-duration', '0s');

        await witness.evaluate(trace => {trace.ending = true});
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect(proxy).toHaveCount(0);
        await expect(ready).toHaveCSS('visibility', 'visible');
        await expect.poll(async () => (await review.boundingBox()).x).toBeCloseTo(to.x, 0);

        const frames        = await witness.evaluate(trace => trace.finish()),
              visibleCancel = frames.filter(({ending, columns}) => ending && columns[2].visible);

        await witness.dispose();
        expect(frames.some(({ending, columns}) => !ending && Math.abs(columns[0].x - start.x) < 1), 'the snapped slot was sampled').toBe(true);
        expect(frames.every(({columns}) => Math.abs(columns[1].x - lockedX) < 1), 'the locked column keeps its position').toBe(true);
        expect(frames.filter(({ending}) => !ending).every(({columns}) =>
            Math.abs(columns[0].x - to.x) < 1 || Math.abs(columns[0].x - start.x) < 1), 'no intermediate positions under reduced motion').toBe(true);
        expect(visibleCancel.length, 'the trace includes the restored column').toBeGreaterThan(0);
        expect(visibleCancel.every(({columns}) => Math.abs(columns[2].x - start.x) < 1),
            'the cancelled column appears only at its starting slot').toBe(true);
        expect(await domOrder('ready')).toEqual(cards)
    });

    test('a column dragged diagonally past the board\'s corner stays inside the board', async ({page, neuralLink}) => {
        const {boardId, domOrder} = await open(page, neuralLink),
              proxy               = page.locator('.neo-dragproxy'),
              board               = await page.locator(`[id="${boardId}"]`).boundingBox(),
              from                = await page.locator(`[id="${boardId}__col__ready"] .neo-board-column-header`).boundingBox(),
              y                   = from.y + from.height / 2;

        await page.mouse.move(from.x + 24, y);
        await page.mouse.down();
        await page.mouse.move(from.x + 44, y, {steps: 4});
        await expect(proxy.locator('.neo-board-column-header')).toHaveCount(1);

        // The board's sort zones clamp to the board: the carried column is clamped by its own size, not its header's
        await page.mouse.move(board.x + board.width + 100, board.y + board.height + 200, {steps: 12});

        const box = await proxy.boundingBox();

        expect(box.y, 'the carried column keeps the board\'s top').toBeGreaterThanOrEqual(board.y - 1);
        expect(box.y + box.height, 'and its bottom').toBeLessThanOrEqual(board.y + board.height + 1);
        expect(box.x + box.width, 'and its right edge').toBeLessThanOrEqual(board.x + board.width + 1);

        const cards = await domOrder('ready');

        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect(proxy).toHaveCount(0);
        expect(await domOrder('ready'), 'a cancelled drag moves nothing').toEqual(cards)
    });

    test('a windowed column dragged by its header carries only the cards it renders', async ({page, neuralLink}) => {
        const {app, boardId, storeId, domOrder} = await open(page, neuralLink),
              proxy                             = page.locator('.neo-dragproxy');

        await seedSliced(app, boardId, storeId, 60, 8);
        await expect.poll(async () => (await domOrder('ready')).length, {message: 'the column windows its 60 cards'}).toBeLessThan(60);

        const rendered = (await domOrder('ready')).length,
              from     = await page.locator(`[id="${boardId}__col__ready"] .neo-board-column-header`).boundingBox(),
              y        = from.y + from.height / 2;

        await page.mouse.move(from.x + 24, y);
        await page.mouse.down();
        await page.mouse.move(from.x + 44, y, {steps: 4});

        await expect(proxy.locator('.neo-board-card'), 'the proxy clones the rendered window only').toHaveCount(rendered);

        await page.mouse.up()
    });

    test('a card drag that starts in a windowed column scrolled to its end keeps the column there, through the drag and after Escape', async ({page, neuralLink}) => {
        const board          = await open(page, neuralLink),
              {body, scroll} = await readyAtEnd(page, board),
              end            = await scroll(),
              // The card nearest the column's middle: the middle itself can fall in the gap between two cards
              cardId         = await body.evaluate(el => {
                  const {height, top} = el.getBoundingClientRect(),
                        offset        = card => {const rect = card.getBoundingClientRect(); return Math.abs(rect.top + rect.height / 2 - top - height / 2)};

                  return [...el.querySelectorAll('.neo-board-card')].sort((a, b) => offset(a) - offset(b))[0]?.id
              });

        expect(cardId, 'a card sits in the middle of the column').toMatch(/__card__ready-/);

        const {height, width, x, y} = await page.locator(`[id="${cardId}"]`).boundingBox();

        await page.mouse.move(x + width / 2, y + height / 2);
        await page.mouse.down();
        await page.mouse.move(x + width / 2 + 20, y + height / 2 + 10, {steps: 4});
        await expect(page.locator('.neo-dragproxy')).toHaveCount(1);
        const [scrolledProxyBox, scrolledInnerBox] = await Promise.all([
            page.locator('.neo-dragproxy').boundingBox(),
            page.locator('.neo-dragproxy > .neo-board-card').boundingBox()
        ]);
        expect(Math.abs(scrolledInnerBox.x - scrolledProxyBox.x), 'scrolled drag proxy card x aligns with proxy').toBeLessThanOrEqual(1);
        expect(Math.abs(scrolledInnerBox.y - scrolledProxyBox.y), 'scrolled drag proxy card y aligns with proxy').toBeLessThanOrEqual(1);
        expect(await scroll(), 'the drag keeps the column where it was scrolled to').toBe(end);

        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect(page.locator('.neo-dragproxy')).toHaveCount(0);
        expect(await scroll(), 'and so does the cancel').toBe(end);

        // Unscrolled multi-row check: rows 0, 1, and 2 each render flush inside the drag proxy with zero row-gap offset
        const backlogCards = board.column('backlog').locator('.neo-board-card');
        for (let row = 0; row < 3; row++) {
            const box = await backlogCards.nth(row).boundingBox(),
                  cx  = box.x + box.width / 2,
                  cy  = box.y + box.height / 2;

            await page.mouse.move(cx, cy);
            await page.mouse.down();
            await page.mouse.move(cx + 16, cy, {steps: 4});
            await expect(page.locator('.neo-dragproxy')).toHaveCount(1);

            const [proxyBox, innerBox] = await Promise.all([
                page.locator('.neo-dragproxy').boundingBox(),
                page.locator('.neo-dragproxy > .neo-board-card').boundingBox()
            ]);
            expect(Math.abs(innerBox.x - proxyBox.x), `backlog row ${row}: card left matches proxy`).toBeLessThanOrEqual(1);
            expect(Math.abs(innerBox.y - proxyBox.y), `backlog row ${row}: card top matches proxy`).toBeLessThanOrEqual(1);

            await page.keyboard.press('Escape');
            await page.mouse.up();
            await expect(page.locator('.neo-dragproxy')).toHaveCount(0)
        }
    });

    test('a drop out of a windowed column scrolled to its end leaves the column at its end', async ({page, neuralLink}) => {
        const board            = await open(page, neuralLink),
              {badge, boardId} = board,
              {body}           = await readyAtEnd(page, board),
              from             = await page.locator(`[id="${boardId}__card__ready-59"]`).boundingBox(),
              to               = await board.column('backlog').boundingBox(),
              x                = from.x + from.width / 2,
              y                = from.y + from.height / 2;

        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x - 20, y - 10, {steps: 4});
        await page.mouse.move(to.x + to.width / 2, to.y + 200, {steps: 20});
        await expect(page.locator(`[id="${boardId}__col__backlog"] .neo-board-card-slot`), 'the card enters Backlog').toHaveCount(1);
        await page.mouse.up();

        await expect(badge('ready'),   'Ready counts one less').toHaveText('59');
        await expect(badge('backlog'), 'Backlog one more').toHaveText('61');
        await expect(page.locator('.neo-dragproxy'), 'the proxy leaves with the drop').toHaveCount(0);
        await expect.poll(() => body.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop), {message: 'Ready still sits at its end'})
            .toBeLessThanOrEqual(1);
        await expect(page.locator(`[id="${boardId}__card__ready-58"]`), 'and shows its new last card').toBeVisible()
    });

    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`at 1440 × 900 all five columns are in view on first paint, the table below them (${theme})`, async ({page, neuralLink}, testInfo) => {
            await page.setViewportSize({height: 900, width: 1440});

            const {boardId} = await open(page, neuralLink, theme);

            for (const status of STATUSES) {
                const id                    = `${boardId}__col__${status}`,
                      {height, width, x, y} = await page.locator(`[id="${id}"]`).boundingBox(),
                      // Whatever the pointer would hit at the column's two edges, below its header
                      edges                 = await page.evaluate(({id, points}) => points.map(([px, py]) =>
                          !!document.elementFromPoint(px, py)?.closest(`[id="${id}"]`)), {id, points: [[x + 2, y + 24], [x + width - 2, y + 24]]});

                expect(x, `${status}: starts in view`).toBeGreaterThanOrEqual(0);
                expect(x + width, `${status}: ends in view`).toBeLessThanOrEqual(1440);
                expect(edges, `${status}: nothing covers either edge`).toEqual([true, true]);
                expect(height, `${status}: a column, not a strip`).toBeGreaterThan(300)
            }

            await testInfo.attach(`board-basic-1440-${theme}`, {body: await page.screenshot(), contentType: 'image/png'})
        })
    }

    test('at 390 × 844 the first screen shows the board, its first column whole, and the table below it', async ({page, neuralLink}, testInfo) => {
        await page.setViewportSize({height: 844, width: 390});

        const {boardId, gridId} = await open(page, neuralLink),
              first             = await page.locator(`[id="${boardId}__col__backlog"]`).boundingBox(),
              table             = await page.locator(`[id="${gridId}"]`).boundingBox();

        expect(first.x, 'the first column starts in view').toBeGreaterThanOrEqual(0);
        expect(first.x + first.width, 'and ends in view').toBeLessThanOrEqual(390);
        expect(first.y, 'at the top of the first screen').toBeLessThan(844 / 2);
        expect(table.y, 'the table starts below the board').toBeGreaterThanOrEqual(first.y + first.height - 1);

        await testInfo.attach('board-basic-390', {body: await page.screenshot(), contentType: 'image/png'})
    });

    test('phone landscape keeps a full card row and the table on screen', async ({page, neuralLink}, testInfo) => {
        await page.setViewportSize({width: 402, height: 714});
        await open(page, neuralLink);

        const panels  = page.locator('.board-example-body'),
              measure = () => panels.evaluate(node => {
                  const board     = node.querySelector('.neo-board'),
                        boardRect = board.getBoundingClientRect(),
                        table     = node.querySelector('.board-example-list'),
                        row       = table.querySelector('.neo-grid-row')?.getBoundingClientRect(),
                        cards     = [...board.querySelectorAll('.neo-board-column-body')].filter(column => {
                            const body = column.getBoundingClientRect(),
                                  card = column.querySelector('.neo-board-card')?.getBoundingClientRect();

                            return card?.height > 0 && card.top >= Math.max(body.top, boardRect.top) &&
                                card.bottom <= Math.min(body.bottom, boardRect.bottom, innerHeight)
                        }).length;

                  return {
                      cards,
                      horizontalScroll: board.scrollWidth > board.clientWidth,
                      tableHeight     : table.offsetHeight,
                      tableRowVisible : row?.height > 0 && row.bottom <= Math.min(table.getBoundingClientRect().bottom, innerHeight)
                  }
              });

        await expect.poll(async () => (await measure()).tableHeight).toBe(260);

        for (const [width, height] of [[714, 402], [844, 390]]) {
            await page.setViewportSize({width, height});
            await expect.poll(measure, `${width} × ${height}`).toMatchObject({
                cards: 5, horizontalScroll: true, tableRowVisible: true
            });
            await testInfo.attach(`board-basic-${width}x${height}`, {body: await page.screenshot(), contentType: 'image/png'})
        }

        await page.setViewportSize({width: 640, height: 320});
        await panels.evaluate(node => {node.scrollTop = node.scrollHeight});
        await expect.poll(async () => (await measure()).tableRowVisible, 'the table can scroll into view with short browser chrome').toBe(true);
        await panels.evaluate(node => {node.scrollTop = 0});

        for (const [width, height] of [[402, 714], [1440, 900]]) {
            await page.setViewportSize({width, height});
            await expect.poll(async () => (await measure()).tableHeight, `${width} × ${height}`).toBe(260)
        }
    });

    test('with swimlanes, every lane header reads toggle, title and count from its start and keeps them in view, also on a board narrower than its columns', async ({page, neuralLink}) => {
        const {app, boardId, storeId} = await open(page, neuralLink),
              lanes                   = ['Alpha', 'Beta', 'Gamma'],
              board                   = page.locator(`[id="${boardId}"]`),
              // Per lane, against the board's padding box (a scrollbar excluded): where the toggle starts, whether
              // toggle, title and count follow in that order, and whether all three lie inside the box
              headers = () => board.evaluate(node => {
                  const left  = node.getBoundingClientRect().left + node.clientLeft,
                        right = left + node.clientWidth,
                        box   = (lane, part) => lane.querySelector(`.neo-board-lane-${part}`).getBoundingClientRect();

                  return [...node.querySelectorAll('.neo-board-lane')].map(lane => {
                      const [toggle, title, count] = ['collapse', 'title', 'count'].map(part => box(lane, part));

                      return {
                          start : Math.round(toggle.left - left),
                          order : toggle.right <= title.left && title.right <= count.left,
                          inView: [toggle, title, count].every(rect => rect.left >= left - 1 && rect.right <= right + 1)
                      }
                  })
              }),
              // Board padding 12, lane border 1, header padding 12
              expected = lanes.map(() => ({start: 25, order: true, inView: true}));

        await app.callMethod(storeId, 'setData', [STATUSES.flatMap(status => lanes.map((lane, i) => ({
            id: `${status}-${lane}`, status, lane, order: i * 1000, title: `${lane} ${status}`, description: 'Short task', tags: [], assignees: []
        })))]);
        // Alpha stays whole and sets the scroll range; Beta stays open but narrows to one column; Gamma folds
        await app.setProperties(boardId, {laneField: 'lane', lanes: lanes.map(value => ({value, collapsed: value === 'Gamma'}))});
        await expect(page.locator(`[id="${boardId}__col__done__Beta"]`)).toHaveCount(1);

        for (const status of STATUSES.slice(1)) {
            await app.setProperties(`${boardId}__col__${status}__Beta`, {collapsed: true})
        }

        await expect.poll(headers, '1920 wide, the columns fit').toEqual(expected);

        for (const [width, height] of [[1280, 720], [390, 844]]) {
            await page.setViewportSize({height, width});
            await expect.poll(() => board.evaluate(node => node.scrollWidth > node.clientWidth), `${width} wide: the columns overflow the board`).toBe(true);
            await expect.poll(headers, `${width} wide, at rest`).toEqual(expected);

            await board.evaluate(node => {node.scrollLeft = node.scrollWidth});
            await expect.poll(headers, `${width} wide, scrolled to the end`).toEqual(expected)
        }
    });

    test('record.set({status, order}) moves the same card instance to the head of another column', async ({page, neuralLink}) => {
        const {boardId, domOrder, push, records} = await open(page, neuralLink),
              [moved]                            = await records('backlog'),
              cardId                             = `${boardId}__card__${moved.id}`;

        // A mark on the DOM element itself: a moved node keeps it, a recreated one would not
        await page.locator(`[id="${cardId}"]`).evaluate(node => {node.dataset.witness = 'moved'});

        await push({id: moved.id, status: 'ready', order: 500});

        await expect.poll(async () => (await domOrder('ready'))[0], {message: 'the card leads the ready column'}).toBe(cardId);
        expect(await domOrder('backlog')).not.toContain(cardId);
        await expect(page.locator(`[id="${cardId}"]`), 'the same DOM node, moved').toHaveAttribute('data-witness', 'moved');
        expect((await records('ready'))[0]).toMatchObject({id: moved.id, order: 500, status: 'ready'})
    });

    test('store.add and store.remove create and destroy exactly one card', async ({page, neuralLink}) => {
        const {boardId, storeId, app, domOrder} = await open(page, neuralLink),
              cardId                            = `${boardId}__card__41`;

        await app.callMethod(storeId, 'add', [{id: 41, title: 'A card from the witness', status: 'ready', order: 99000}]);

        await expect.poll(async () => (await domOrder('ready')).length).toBe(COUNTS.ready + 1);
        expect((await domOrder('ready')).at(-1)).toBe(cardId);
        await expect(page.locator('.neo-board-card')).toHaveCount(41);

        await app.callMethod(storeId, 'remove', [41]);

        await expect.poll(async () => (await domOrder('ready')).length).toBe(COUNTS.ready);
        await expect(page.locator(`[id="${cardId}"]`)).toHaveCount(0);
        await expect(page.locator('.neo-board-card')).toHaveCount(40)
    });

    // An invariant: two header updates in flight keep one badge node
    test('a column header keeps one badge node through a quick out-and-back', async ({page, neuralLink}) => {
        const {badge, push, records} = await open(page, neuralLink),
              [moved]                = await records('in-progress');

        // Out, until the header shows it, then straight back: the second update starts while the first settles
        await push({id: moved.id, status: 'review'});
        await expect(badge('in-progress').first()).toHaveText('5/5');
        await push({id: moved.id, status: 'in-progress'});

        await expect(badge('in-progress'), 'one badge node').toHaveCount(1);
        await expect(badge('in-progress')).toHaveText('6/5');
        await expect(badge('review')).toHaveCount(1);
        await expect(badge('review')).toHaveText('2/3')
    });

    test('double-click and F2 focus the inline title field; Enter commits once without opening the CardEditor, and Escape writes nothing', async ({page, neuralLink}) => {
        const {records} = await open(page, neuralLink),
              card0     = page.locator('.neo-board-card').first(),
              title0    = card0.locator('.neo-board-card-title'),
              before0   = (await title0.innerText()).trim();

        await title0.dblclick();

        const input0 = card0.locator('.neo-board-card-inline-editor input');

        await input0.waitFor({timeout: 5000});
        await expect.poll(() => input0.evaluate(el => el === document.activeElement)).toBe(true);

        await input0.fill(`${before0} X`);
        await input0.press('Enter');

        await expect(card0.locator('.neo-board-card-title')).toHaveText(`${before0} X`);
        await expect(page.locator('.neo-board-card-editor')).toBeHidden();
        expect((await records('backlog'))[0].title).toBe(`${before0} X`);
        await expect(card0).toBeFocused();

        const card1   = page.locator('.neo-board-card').nth(1),
              before1 = (await card1.locator('.neo-board-card-title').innerText()).trim();

        await card1.focus();
        await expect(card1).toBeFocused();
        await page.keyboard.press('F2');

        const input1 = card1.locator('.neo-board-card-inline-editor input');

        await input1.waitFor({timeout: 5000});
        await expect.poll(() => input1.evaluate(el => el === document.activeElement)).toBe(true);

        await input1.fill(`${before1} discarded`);
        await input1.press('Escape');

        await expect(card1.locator('.neo-board-card-title')).toHaveText(before1);
        expect((await records('backlog'))[1].title).toBe(before1)
    });

    test('openCardEditor shows the editor for a record whose card is not rendered', async ({page, neuralLink}) => {
        const {app, boardId, storeId} = await open(page, neuralLink);

        await seedSliced(app, boardId, storeId, 20, 3);
        await expect(page.locator(`[id="${boardId}__card__backlog-15"]`)).toHaveCount(0);

        await app.callMethod(boardId, 'openCardEditor', ['backlog-15']);
        await expect(page.locator('.neo-board-card-editor')).toBeVisible()
    });

    test('menu button opens the CardEditor; Cancel discards edits and Save by click writes the status change and closes the editor', async ({page, neuralLink}) => {
        const {app, boardId, records, storeId} = await open(page, neuralLink);

        await seedSliced(app, boardId, storeId, 20, 3);

        await page.locator(`[id="${boardId}__card__backlog-0"] .neo-board-card-menu-button`).click();

        const dialog = page.locator('.neo-board-card-editor');

        await dialog.waitFor({state: 'visible', timeout: 5000});
        await app.callMethod(`${boardId}__editor`, 'setFieldValue', ['title', 'Discarded title']);
        await page.locator('.neo-board-card-editor-cancel').click();
        await expect(dialog).toBeHidden();
        expect((await records('backlog'))[0].title).toBe('backlog task 0');

        await page.locator(`[id="${boardId}__card__backlog-0"] .neo-board-card-menu-button`).click();
        await dialog.waitFor({state: 'visible', timeout: 5000});
        await app.callMethod(`${boardId}__editor`, 'setFieldValue', ['status', 'done']);
        await page.locator('.neo-board-card-editor-save').click();
        await expect(dialog).toBeHidden();

        const doneRecords = await records('done');

        expect(doneRecords.at(-1)).toMatchObject({id: 'backlog-0', status: 'done'})
    });

    test('saving a due date in CardEditor renders a <time> badge on the card and clearing it removes the badge', async ({page, neuralLink}) => {
        const
            {app, boardId, records} = await open(page, neuralLink),
            card                    = page.locator(`[id="${boardId}__card__1"]`),
            dueBadge                = card.locator('time.neo-board-card-due-date'),
            dialog                  = page.locator('.neo-board-card-editor'),
            futureDate              = new Date(Date.now() + 7 * 86_400_000),
            futureIso               = futureDate.toISOString().slice(0, 10),
            futureLabel             = `Due ${new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'}).format(futureDate)}`;

        await expect(dueBadge).toHaveCount(0);

        await card.locator('.neo-board-card-menu-button').click();
        await expect(dialog).toBeVisible();
        await app.callMethod(`${boardId}__editor`, 'setFieldValue', ['dueDate', futureIso]);
        await page.locator('.neo-board-card-editor-save').click();
        await expect(dialog).toBeHidden();

        expect((await records('backlog')).find(record => record.id === 1)?.dueDate).toBe(futureIso);
        await expect(dueBadge).toBeVisible();
        await expect(dueBadge).toHaveAttribute('datetime', futureIso);
        await expect(dueBadge).toHaveText(futureLabel);

        const dueColors = await dueBadge.evaluate(el => [
            getComputedStyle(el).color,
            getComputedStyle(el.closest('.neo-board-card')).backgroundColor
        ]);
        expect(paintContrast(...dueColors), 'dueDate badge meets WCAG 4.5:1 against card background').toBeGreaterThanOrEqual(4.5);

        await card.locator('.neo-board-card-menu-button').click();
        await expect(dialog).toBeVisible();
        await app.callMethod(`${boardId}__editor`, 'setFieldValue', ['dueDate', '']);
        await page.locator('.neo-board-card-editor-save').click();
        await expect(dialog).toBeHidden();

        await expect(dueBadge).toHaveCount(0)
    });

    test('the card editor keeps WCAG contrast on Save in neo-light and on header icons and field outlines in cyberpunk', async ({page, neuralLink}) => {
        const measureEditor = () => page.locator('.neo-board-card-editor').evaluate(editor => {
            const editorBg = getComputedStyle(editor).backgroundColor,
                  header   = editor.querySelector('.neo-header-toolbar'),
                  headerBg = getComputedStyle(header).backgroundColor,
                  saveBtn  = editor.querySelector('.neo-board-card-editor-save'),
                  saveText = editor.querySelector('.neo-board-card-editor-save .neo-button-text') || saveBtn;

            document.activeElement?.blur?.();

            return {
                save : [getComputedStyle(saveText).color, getComputedStyle(saveBtn).backgroundColor],
                icons: [...editor.querySelectorAll('.neo-header-toolbar .neo-button-glyph')]
                    .map(glyph => [getComputedStyle(glyph).color, headerBg]),
                fieldBorders : [...editor.querySelectorAll('.neo-textfield-input, .neo-selectfield-input')].map(input => {
                    const style = getComputedStyle(input);
                    return {
                        colors: [style.borderTopColor, editorBg],
                        style : style.borderTopStyle,
                        width : parseFloat(style.borderTopWidth)
                    }
                })
            }
        });

        const light = await open(page, neuralLink, 'neo-theme-neo-light');

        await light.app.callMethod(light.boardId, 'openCardEditor', [1]);
        await expect(page.locator('.neo-board-card-editor')).toBeVisible();
        expect((await light.app.getComponent(`${light.boardId}__editor`, ['hidden'])).hidden).toBe(false);

        const lightMetrics = await measureEditor();

        expect(paintContrast(...lightMetrics.save), 'neo-light Save label >= 4.5:1').toBeGreaterThanOrEqual(4.5);

        const cyber = await open(page, neuralLink, 'neo-theme-cyberpunk');

        await cyber.app.callMethod(cyber.boardId, 'openCardEditor', [1]);
        await expect(page.locator('.neo-board-card-editor')).toBeVisible();
        expect((await cyber.app.getComponent(`${cyber.boardId}__editor`, ['hidden'])).hidden).toBe(false);

        const cyberMetrics = await measureEditor();

        expect(cyberMetrics.icons.length).toBeGreaterThanOrEqual(1);
        cyberMetrics.icons.forEach(colors => expect(paintContrast(...colors), 'cyberpunk header icon >= 3:1').toBeGreaterThanOrEqual(3));
        expect(cyberMetrics.fieldBorders.length).toBeGreaterThanOrEqual(7);
        cyberMetrics.fieldBorders.forEach(border => {
            expect(border.width, 'cyberpunk field border width').toBeGreaterThanOrEqual(1);
            expect(border.style).not.toBe('none');
            expect(paintContrast(...border.colors), 'cyberpunk unfocused field outline >= 3:1').toBeGreaterThanOrEqual(3)
        })
    });

    test('a touch cancelled over Ready leaves card 1 in Backlog with zero cardMove, and an immediate follow-up touch drag commits once (#21765)', async ({page, neuralLink}) => {
        const cdp   = await page.context().newCDPSession(page),
              touch = (type, points) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: points});

        await cdp.send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 1});
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'maxTouchPoints', {configurable: true, get: () => 1})
        });

        const {app, boardId, domOrder, gridId, records} = await open(page, neuralLink),
              cardId                                    = `${boardId}__card__1`,
              proxy                                     = page.locator('.neo-dragproxy'),
              row                                       = page.locator(`[id="${gridId}"]`).getByRole('row').filter({hasText: 'Design the login form'}),
              sensorState                               = () => page.evaluate(async () => {
                  const sensor = await Neo.main.addon.DragDrop.getPointerSensor();

                  return {
                      active  : document.body.classList.contains('neo-drag-active'),
                      captured: sensor.hasCapture,
                      dragging: sensor.dragging,
                      engaged : Boolean(sensor.currentElement)
                  }
              }),
              idleSensor = {active: false, captured: false, dragging: false, engaged: false};

        const appWorker = page.workers().find(worker => worker.url().includes('/worker/App.mjs'));
        expect(appWorker, 'dedicated App Worker is attached').toBeTruthy();

        await appWorker.evaluate(id => {
            globalThis.__boardCardMoves = 0;
            Neo.get(id).on('cardMove', () => { globalThis.__boardCardMoves++ })
        }, boardId);

        const readCardMoves = () => appWorker.evaluate(() => globalThis.__boardCardMoves);

        const initialBacklogOrder = await domOrder('backlog'),
              initialReadyOrder   = await domOrder('ready'),
              initialCard1        = (await records('backlog')).find(record => record.id === 1);

        expect(initialCard1).toMatchObject({id: 1, order: 1000, status: 'backlog'});

        const from   = await page.locator(`[id="${cardId}"]`).boundingBox(),
              to     = await page.locator(`[id="${boardId}__col__ready"]`).boundingBox(),
              startX = Math.round(from.x + from.width / 2),
              startY = Math.round(from.y + from.height / 2),
              dropX  = Math.round(to.x + to.width / 2),
              dropY  = Math.round(to.y + 120);

        // 1. Long-press card 1 in Backlog past touchDelay (200ms), drag over Ready, then dispatch native touchCancel
        await touch('touchStart', [{x: startX, y: startY}]);
        await expect(proxy, 'long-press arms the touch drag and mounts the proxy').toHaveCount(1);
        expect((await sensorState()).captured, 'engaged touch drag holds pointer capture').toBe(true);

        for (let step = 1; step <= 8; step++) {
            await touch('touchMove', [{
                x: Math.round(startX + (dropX - startX) * (step / 8)),
                y: Math.round(startY + (dropY - startY) * (step / 8))
            }])
        }

        expect((await records('backlog')).find(record => record.id === 1), 'while held over Ready, card 1 still belongs to Backlog')
            .toMatchObject({id: 1, order: 1000, status: 'backlog'});

        await touch('touchCancel', []);

        await expect(proxy, 'canceled touch removes the drag proxy').toHaveCount(0);
        await expect.poll(sensorState, {message: 'canceled touch releases capture and resets the sensor'}).toEqual(idleSensor);

        expect((await records('backlog')).find(record => record.id === 1), 'card 1 retains Backlog status and order 1000 after touchCancel')
            .toMatchObject({id: 1, order: 1000, status: 'backlog'});
        expect((await records('ready')).some(record => record.id === 1), 'Ready gains no card on touchCancel').toBe(false);
        expect(await domOrder('backlog')).toEqual(initialBacklogOrder);
        expect(await domOrder('ready')).toEqual(initialReadyOrder);
        expect(await readCardMoves(), 'touchCancel emits zero cardMove').toBe(0);
        await expect(row).toContainText('Backlog');

        // 2. Immediately run a normal touch drag on the same path and release with touchEnd -> commits once
        await touch('touchStart', [{x: startX, y: startY}]);
        await expect(proxy, 'an immediate next touch gesture after cancel arms cleanly').toHaveCount(1);

        for (let step = 1; step <= 8; step++) {
            await touch('touchMove', [{
                x: Math.round(startX + (dropX - startX) * (step / 8)),
                y: Math.round(startY + (dropY - startY) * (step / 8))
            }])
        }

        await touch('touchEnd', []);

        await expect.poll(async () => (await records('ready')).some(record => record.id === 1), {
            message: 'normal touchEnd over Ready commits card 1 to Ready'
        }).toBe(true);
        await expect(proxy).toHaveCount(0);
        await expect.poll(sensorState).toEqual(idleSensor);
        expect(await readCardMoves(), 'normal touchEnd commits exactly one cardMove').toBe(1);
        expect((await records('backlog')).some(record => record.id === 1)).toBe(false);
        expect((await records('ready')).filter(record => record.id === 1)).toHaveLength(1);
        await expect(row).toContainText('Ready')
    })
});

/**
 * @summary On a phone the board shows one column and a sliver of the next: a card held near the board's edge scrolls
 * the board, and held near a column's top or bottom edge it scrolls that column, while the pointer stays still.
 */
test.describe('Board, basic example at 402 × 714: a held card scrolls the board and its columns', () => {
    test.setTimeout(120000);
    test.use({viewport: {height: 714, width: 402}});

    const
        scrollOf = locator => locator.evaluate(el => ({
            left   : Math.round(el.scrollLeft),
            maxLeft: el.scrollWidth - el.clientWidth,
            maxTop : el.scrollHeight - el.clientHeight,
            top    : Math.round(el.scrollTop)
        })),
        // Touch input through CDP, armed before the page loads, as the hold-to-drag test above does
        armTouch = async page => {
            const cdp = await page.context().newCDPSession(page);

            await cdp.send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 1});
            await page.addInitScript(() => {
                Object.defineProperty(navigator, 'maxTouchPoints', {configurable: true, get: () => 1})
            });

            return (type, points) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: points})
        };

    test('a card held at the board\'s right edge scrolls it until the last column, drops there, and held at the left edge scrolls back', async ({page, neuralLink}) => {
        const {boardId, records} = await open(page, neuralLink),
              board              = page.locator(`[id="${boardId}"]`),
              boardBox           = await board.boundingBox(),
              cardId             = `${boardId}__card__1`,
              start              = await scrollOf(board);

        expect(start.left, 'the board opens at its first column').toBe(0);
        expect(start.maxLeft, 'the board is wider than the phone').toBeGreaterThan(200);

        let from = await page.locator(`[id="${cardId}"]`).boundingBox(),
            y    = Math.round(from.y + from.height / 2);

        await page.mouse.move(from.x + from.width / 2, y);
        await page.mouse.down();
        await page.mouse.move(from.x + from.width / 2 + 20, y, {steps: 4});
        await expect(page.locator('.neo-dragproxy')).toHaveCount(1);

        // Held still, 8px inside the board's right edge: only the zone can move the board now
        await page.mouse.move(boardBox.x + boardBox.width - 8, y, {steps: 8});
        await expect.poll(async () => start.maxLeft - (await scrollOf(board)).left, {message: 'the held card scrolls the board to its end', timeout: 15000})
            .toBeLessThanOrEqual(1);

        const done = await page.locator(`[id="${boardId}__col__done"]`).boundingBox();

        expect(done.x + done.width, 'the last column is reachable').toBeLessThanOrEqual(boardBox.x + boardBox.width + 1);

        await page.mouse.move(done.x + done.width / 2, y, {steps: 8});
        await expect(page.locator(`[id="${boardId}__col__done"] .neo-board-card-slot`), 'the card enters Done').toHaveCount(1);
        await page.mouse.up();

        await expect.poll(async () => (await records('done')).some(record => record.id === 1), {message: 'card 1 is a Done record'}).toBe(true);
        await expect(page.locator('.neo-dragproxy')).toHaveCount(0);

        from = await page.locator(`[id="${cardId}"]`).boundingBox();
        y    = Math.round(from.y + from.height / 2);

        await page.mouse.move(from.x + from.width / 2, y);
        await page.mouse.down();
        await page.mouse.move(from.x + from.width / 2 - 20, y, {steps: 4});
        await expect(page.locator('.neo-dragproxy')).toHaveCount(1);

        await page.mouse.move(boardBox.x + 8, y, {steps: 8});
        await expect.poll(async () => (await scrollOf(board)).left, {message: 'held at the left edge, the board scrolls back', timeout: 15000})
            .toBe(0);

        const backlog = await page.locator(`[id="${boardId}__col__backlog"]`).boundingBox();

        await page.mouse.move(backlog.x + backlog.width / 2, y, {steps: 8});
        await expect(page.locator(`[id="${boardId}__col__backlog"] .neo-board-card-slot`), 'the card enters Backlog').toHaveCount(1);
        await page.mouse.up();

        await expect.poll(async () => (await records('backlog')).some(record => record.id === 1), {message: 'card 1 is a Backlog record again'}).toBe(true)
    });

    test('a touch hold-to-drag held at the board\'s right edge scrolls it until the last column and drops there', async ({page, neuralLink}) => {
        const touch              = await armTouch(page),
              {boardId, records} = await open(page, neuralLink),
              board              = page.locator(`[id="${boardId}"]`),
              boardBox           = await board.boundingBox(),
              from               = await page.locator(`[id="${boardId}__card__1"]`).boundingBox(),
              start              = await scrollOf(board),
              x                  = Math.round(from.x + from.width / 2),
              y                  = Math.round(from.y + from.height / 2),
              edge               = Math.round(boardBox.x + boardBox.width - 8);

        await touch('touchStart', [{x, y}]);
        await expect(page.locator('.neo-dragproxy'), 'the long press arms the drag').toHaveCount(1);

        for (let step = 1; step <= 8; step++) {
            await touch('touchMove', [{x: Math.round(x + (edge - x) * step / 8), y}])
        }

        await expect.poll(async () => start.maxLeft - (await scrollOf(board)).left, {message: 'the held finger scrolls the board to its end', timeout: 15000})
            .toBeLessThanOrEqual(1);

        const done  = await page.locator(`[id="${boardId}__col__done"]`).boundingBox(),
              dropX = Math.round(done.x + done.width / 2);

        for (let step = 1; step <= 4; step++) {
            await touch('touchMove', [{x: Math.round(edge + (dropX - edge) * step / 4), y}])
        }

        await expect(page.locator(`[id="${boardId}__col__done"] .neo-board-card-slot`), 'the card enters Done').toHaveCount(1);
        await touch('touchEnd', []);

        await expect.poll(async () => (await records('done')).some(record => record.id === 1), {message: 'card 1 is a Done record'}).toBe(true);
        await expect(page.locator('.neo-dragproxy')).toHaveCount(0)
    });

    test('a card held near a long column\'s bottom edge scrolls the column and lands there; the column keeps its position, and its top edge scrolls back', async ({page, neuralLink}) => {
        const board                                    = await open(page, neuralLink),
              {app, boardId, column, records, storeId} = board,
              body                                     = column('backlog').locator('.neo-board-column-body');

        // 30 cards a column, every one rendered: a long column that does not window
        await seedSliced(app, boardId, storeId, 30, null);
        await expect.poll(async () => (await board.domOrder('backlog')).length, {message: 'Backlog renders its 30 cards'}).toBe(30);

        const start = await scrollOf(body);

        expect(start.maxTop, 'Backlog is taller than its viewport').toBeGreaterThan(400);

        const bodyBox = await body.boundingBox(),
              from    = await page.locator(`[id="${boardId}__card__backlog-0"]`).boundingBox(),
              x       = Math.round(from.x + from.width / 2),
              y       = Math.round(from.y + from.height / 2);

        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + 10, {steps: 4});
        await expect(page.locator('.neo-dragproxy')).toHaveCount(1);

        // Held still, 8px inside the column body's bottom edge
        await page.mouse.move(x, Math.round(bodyBox.y + bodyBox.height - 8), {steps: 8});
        await expect.poll(async () => (await scrollOf(body)).top, {message: 'the held card scrolls Backlog to its end', timeout: 15000})
            .toBeGreaterThanOrEqual(start.maxTop - 1);
        await expect(page.locator(`[id="${boardId}__card__backlog-0"]`), 'the held card stays rendered').toHaveCount(1);

        const end = (await scrollOf(body)).top;

        await page.mouse.up();

        await expect.poll(async () => (await records('backlog')).findIndex(record => record.id === 'backlog-0'), {message: 'backlog-0 lands among the last cards'})
            .toBeGreaterThan(20);
        expect((await scrollOf(body)).top, 'the drop keeps the column where the drag scrolled it').toBeGreaterThanOrEqual(end - 1);

        const moved = await page.locator(`[id="${boardId}__card__backlog-0"]`).boundingBox();

        await page.mouse.move(x, Math.round(moved.y + moved.height / 2));
        await page.mouse.down();
        await page.mouse.move(x, Math.round(moved.y + moved.height / 2) - 10, {steps: 4});
        await expect(page.locator('.neo-dragproxy')).toHaveCount(1);

        await page.mouse.move(x, Math.round(bodyBox.y + 8), {steps: 8});
        await expect.poll(async () => (await scrollOf(body)).top, {message: 'held at the top edge, Backlog scrolls back to its start', timeout: 15000})
            .toBe(0);

        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect(page.locator('.neo-dragproxy')).toHaveCount(0)
    });

    test('a card held near a windowed column\'s bottom edge scrolls it past its window to its end while the held card stays rendered, and the cancel keeps the position', async ({page, neuralLink}) => {
        const board                           = await open(page, neuralLink),
              {app, boardId, column, storeId} = board,
              body                            = column('backlog').locator('.neo-board-column-body'),
              cardId                          = `${boardId}__card__backlog-1`;

        // 60 cards a column, 20 rendered at a time
        await seedSliced(app, boardId, storeId, 60, 20);
        await expect.poll(async () => (await board.domOrder('backlog')).length, {message: 'Backlog windows its 60 cards'}).toBeLessThan(60);

        const bodyBox = await body.boundingBox(),
              from    = await page.locator(`[id="${cardId}"]`).boundingBox(),
              x       = Math.round(from.x + from.width / 2),
              y       = Math.round(from.y + from.height / 2);

        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + 10, {steps: 4});
        await expect(page.locator('.neo-dragproxy')).toHaveCount(1);

        await page.mouse.move(x, Math.round(bodyBox.y + bodyBox.height - 8), {steps: 8});
        await expect.poll(async () => (await scrollOf(body)).top, {message: 'the held card scrolls Backlog', timeout: 15000})
            .toBeGreaterThan(300);
        await expect(page.locator(`[id="${cardId}"]`), 'the held card stays rendered').toHaveCount(1);

        // Past its window's cards the window moves under the drag, and the scroll settles at the column's end
        await expect.poll(async () => {
            const before = (await scrollOf(body)).top;
            await page.waitForTimeout(250);
            return before === (await scrollOf(body)).top
        }, {message: 'Backlog holds still', timeout: 30000}).toBe(true);
        await expect(page.locator(`[id="${boardId}__card__backlog-59"]`), 'at its last card').toBeVisible();
        await expect(page.locator(`[id="${cardId}"]`), 'the held card still rendered').toHaveCount(1);

        const held = (await scrollOf(body)).top;

        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect(page.locator('.neo-dragproxy')).toHaveCount(0);

        await expect.poll(async () => Math.abs((await scrollOf(body)).top - held), {message: 'the cancel keeps Backlog where the drag scrolled it'})
            .toBeLessThanOrEqual(1);
        await expect(page.locator(`[id="${boardId}__card__backlog-1"]`), 'and its window follows the scroll again').toHaveCount(0)
    })
});
