import {test, expect} from '../../fixtures.mjs';

/**
 * @summary The support desk example: 10,000 tickets in five windowed columns, New holding 6,200.
 *
 * A column renders a window of `maxRenderedCards` (100) plus `overscan` (10) cards, so five columns hold at most
 * 5 × 110 cards in the DOM whatever the store holds. Scrolls and drags are real input; the headers and the toolbar's
 * counter are read from the page.
 *
 * Run: npm run test-e2e -- test/playwright/e2e/board/BigData.spec.mjs
 */
const
    THEMES  = ['neo-theme-neo-dark', 'neo-theme-neo-light', 'neo-theme-light', 'neo-theme-dark', 'neo-theme-cyberpunk'],
    STAGES  = ['new', 'triage', 'waiting', 'solved', 'closed'],
    MAX_DOM = 5 * 110,
    // Opens the example and collects console errors
    open = async (page, theme) => {
        const errors = [];

        // The test server has no favicon: that request is the browser's own, not the example's
        page.on('console', msg => {
            const {url} = msg.location();
            msg.type() === 'error' && !url?.endsWith('/favicon.ico') && errors.push(`${msg.text()} ${url}`.trim())
        });
        page.on('pageerror', err => errors.push(err.message));

        await page.goto(`/examples/board/bigData/index.html${theme ? `?theme=${theme}` : ''}`);
        await page.locator('.neo-board-card').first().waitFor({timeout: 30000});

        const counter = page.locator('.desk-counter');
        await expect(counter).toContainText('in the DOM');

        return {
            counter,
            errors,
            badge : stage => page.locator(`[id$="__col__${stage}"] .neo-board-column-count`),
            body  : stage => page.locator(`[id$="__col__${stage}"] .neo-board-column-body`),
            cards : ()    => page.locator('.neo-board-card').count(),
            column: stage => page.locator(`[id$="__col__${stage}"]`)
        }
    },
    // Scrolls a column body to the end in jumps, checking after each that its viewport shows cards, not a blank stretch
    scrollToEnd = async (page, body) => {
        const box    = await body.boundingBox();
        let   blanks = 0;

        for (let i = 1; i <= 6; i++) {
            await body.evaluate((el, f) => { el.scrollTop = (el.scrollHeight - el.clientHeight) * f }, i / 6);
            await page.waitForTimeout(250);

            const hits = await page.evaluate(({x, y, h}) => [.2, .5, .8].map(f => !!document.elementFromPoint(x, y + h * f)?.closest('.neo-board-card')),
                {x: box.x + box.width / 2, y: box.y, h: box.height});

            hits.some(Boolean) || blanks++
        }

        // The window re-measures its stride as it moves, which grows the content under a written end: rest at the
        // true end before the caller reads it
        await expect.poll(async () => {
            const before = await body.evaluate(el => { el.scrollTop = el.scrollHeight; return Math.round(el.scrollTop) });
            await page.waitForTimeout(250);
            return before === await body.evaluate(el => Math.round(el.scrollTop))
        }, {message: 'the column rests at its end'}).toBe(true);

        return blanks
    },
    // The toolbar shows its theme switcher in view, and nothing in it runs past the screen's edge
    switcherInView = async (page, width) => {
        const switcher = page.locator('.desk-toolbar .neo-themeswitcher');

        await expect(switcher, 'the theme switcher is in the toolbar').toBeVisible();

        const box = await switcher.boundingBox();

        expect(box.x + box.width, 'and ends in view').toBeLessThanOrEqual(width);
        expect(await page.locator('.desk-toolbar').evaluate(el => el.scrollWidth <= el.clientWidth), 'the toolbar does not overflow').toBe(true)
    };

test.describe('Board, big data example: 10,000 tickets in windowed columns', () => {
    test.setTimeout(120000);
    test.use({viewport: {height: 900, width: 1440}});

    test('the counter names 10,000 cards and the DOM holds at most five windows of them', async ({page}) => {
        const {badge, cards, counter, errors} = await open(page);

        expect(await Promise.all(STAGES.map(stage => badge(stage).innerText()))).toEqual(['6200', '1500', '1100', '800', '400']);

        const inDom = await cards();

        expect(inDom).toBeLessThanOrEqual(MAX_DOM);
        await expect(counter, 'the counter counts the DOM').toHaveText(`10,000 cards · ${inDom} in the DOM`);
        expect(errors).toEqual([])
    });

    test('New scrolls to its end without a blank stretch, and the last card drags into Triage', async ({page}, testInfo) => {
        const {badge, body, cards, column, counter, errors} = await open(page);

        expect(await scrollToEnd(page, body('new')), 'no blank stretch on the way down').toBe(0);
        expect(await cards(), 'after the scroll').toBeLessThanOrEqual(MAX_DOM);
        await expect(page.locator('[id$="__card__t-6200"]'), 'the last ticket is rendered at the end').toBeVisible();

        await testInfo.attach('board-big-data-end-of-new', {body: await page.screenshot(), contentType: 'image/png'});

        const last = page.locator('[id$="__card__t-6200"]'),
              from = await last.boundingBox(),
              to   = await column('triage').boundingBox(),
              x    = from.x + from.width / 2,
              y    = Math.min(from.y + from.height / 2, (await body('new').boundingBox()).y + (await body('new').boundingBox()).height - 12);

        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 20, y - 10, {steps: 4});
        await page.mouse.move(to.x + to.width / 2, to.y + 200, {steps: 20});
        await expect(page.locator('[id$="__col__triage"] .neo-board-card-slot'), 'the card enters Triage').toHaveCount(1);
        await page.mouse.up();

        await expect(badge('new'),    'New counts one less').toHaveText('6199');
        await expect(badge('triage'), 'Triage one more').toHaveText('1501');
        await expect(page.locator('.neo-dragproxy'), 'the proxy leaves with the drop').toHaveCount(0);

        // New stays where it was scrolled to, at its end, and filled
        const newBox = await body('new').boundingBox();

        await expect.poll(() => body('new').evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop), {message: 'New still sits at its end'})
            .toBeLessThanOrEqual(1);
        await expect(page.locator('[id$="__card__t-6199"]'), 'and shows its new last ticket').toBeVisible();
        await expect.poll(() => page.evaluate(({x, y, h}) => [.2, .5, .8].every(f => !!document.elementFromPoint(x, y + h * f)?.closest('.neo-board-card')),
            {x: newBox.x + newBox.width / 2, y: newBox.y, h: newBox.height}), {message: 'no blank stretch in New after the drop'}).toBe(true);

        const inDom = await cards();

        expect(inDom, 'after the drop').toBeLessThanOrEqual(MAX_DOM);
        await expect(counter).toHaveText(`10,000 cards · ${inDom} in the DOM`);
        expect(errors).toEqual([])
    });

    test('a collapsed column takes its cards out of the DOM and out of the counter, and brings them back', async ({page}) => {
        const {body, cards, column, counter, errors} = await open(page),
              before                                 = await cards(),
              collapse                               = column('new').locator('.neo-board-column-collapse'),
              // The counter names what the DOM holds
              inSync   = async () => await counter.innerText() === `10,000 cards · ${await cards()} in the DOM`;

        await collapse.click();
        await expect(column('new'), 'New collapses').toHaveClass(/neo-board-column-collapsed/);
        await expect(body('new').locator('.neo-board-card'), 'its cards leave the DOM').toHaveCount(0);
        expect(await cards(), 'the board holds fewer cards').toBeLessThan(before);
        await expect.poll(inSync, {message: 'the counter drops them too'}).toBe(true);

        await collapse.click();
        await expect(column('new'), 'New opens again').not.toHaveClass(/neo-board-column-collapsed/);
        await expect.poll(cards, {message: 'its cards come back'}).toBe(before);
        await expect.poll(inSync, {message: 'and so does the counter'}).toBe(true);
        expect(errors).toEqual([])
    });

    for (const theme of THEMES) {
        test(`at 1440 × 900 the five columns are in view (${theme})`, async ({page}, testInfo) => {
            const {column, errors} = await open(page, theme);

            for (const stage of STAGES) {
                const {width, x} = await column(stage).boundingBox();

                expect(x, `${stage}: starts in view`).toBeGreaterThanOrEqual(0);
                expect(x + width, `${stage}: ends in view`).toBeLessThanOrEqual(1440)
            }

            await switcherInView(page, 1440);
            expect(errors).toEqual([]);
            await testInfo.attach(`board-big-data-1440-${theme}`, {body: await page.screenshot(), contentType: 'image/png'})
        })
    }

    test('at 390 × 844 New fits the screen whole, under the counter', async ({page}, testInfo) => {
        await page.setViewportSize({height: 844, width: 390});

        const {column, counter, errors} = await open(page),
              first                     = await column('new').boundingBox(),
              line                      = await counter.boundingBox();

        expect(first.x, 'New starts in view').toBeGreaterThanOrEqual(0);
        expect(first.x + first.width, 'and ends in view').toBeLessThanOrEqual(390);
        expect(first.y, 'below the counter').toBeGreaterThan(line.y + line.height);
        await switcherInView(page, 390);
        expect(errors).toEqual([]);

        await testInfo.attach('board-big-data-390', {body: await page.screenshot(), contentType: 'image/png'})
    })
});

/**
 * @summary A card held at a scrolled column's top or bottom edge scrolls that column past the cards its window renders,
 * in the column the card started in and in one it entered: at the rendered cards' end the drag moves the window and
 * enters the column again. A sampler reads every frame of the hold.
 */
test.describe('Board, big data example: a held card scrolls a windowed column past the cards it renders', () => {
    test.setTimeout(180000);
    test.use({viewport: {height: 900, width: 1440}});

    const
        ticket  = id => Number(id.split('__card__t-').pop()),
        // Binds the Neural Link and triples the edge scroll's step, so a hold crosses windows in seconds
        connect = async neuralLink => {
            const app   = await neuralLink.connectToApp('BoardBigData'),
                  first = async className => [await app.findInstances({className}, ['id'])].flat()[0]?.id;

            await app.setProperties(await first('Neo.board.SortZone'), {edgeScrollSpeed: 48});

            return {app, storeId: await first('Neo.examples.board.bigData.TicketStore')}
        },
        // A column's cards in DOM order, those its viewport shows from the top (the landing slot left out), and those it
        // shows at least 24px of, which a press lands on
        view = body => body.evaluate(el => {
            const box     = el.getBoundingClientRect(),
                  cards   = [...el.querySelectorAll('.neo-board-card')],
                  visible = cards.filter(card => !card.classList.contains('neo-board-card-slot'))
                      .map(card => ({id: card.id, rect: card.getBoundingClientRect()}))
                      .filter(({rect}) => rect.bottom > box.top && rect.top < box.bottom)
                      .sort((a, b) => a.rect.top - b.rect.top);

            return {
                pressable: visible.filter(({rect}) => Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top) >= 24).map(({id}) => id),
                rendered : cards.map(card => card.id),
                visible  : visible.map(({id}) => id)
            }
        }),
        // Rests a column at a fraction of its scroll range once its window has followed the scroll
        restAt = async (page, body, fraction) => {
            await body.evaluate((el, f) => { el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * f) }, fraction);
            await expect.poll(async () => {
                const before = await body.evaluate(el => Math.round(el.scrollTop));
                await page.waitForTimeout(250);
                return before === await body.evaluate(el => Math.round(el.scrollTop)) && (await view(body)).visible.length > 3
            }, {message: 'the column rests with its window under its viewport'}).toBe(true)
        },
        // Presses a card in the middle of the part its column shows, and moves it far enough to start the drag
        grab = async (page, body, cardId) => {
            const box  = await page.locator(`[id="${cardId}"]`).boundingBox(),
                  port = await body.boundingBox(),
                  x    = Math.round(box.x + box.width / 2),
                  y    = Math.round((Math.max(box.y, port.y) + Math.min(box.y + box.height, port.y + port.height)) / 2);

            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + 10, y + 10, {steps: 4});
            await expect(page.locator('.neo-dragproxy'), 'the drag starts').toHaveCount(1);

            return {x: x + 10, y: y + 10}
        },
        // Samples every frame until finished: the longest runs of frames in which two of the body's cards overlap and in
        // which a stretch of its viewport 60px or taller shows no card, and the frames in which the held card was not in
        // the DOM. The first overlap names its frame and its two cards, with each card's `position`.
        watch = (page, body, heldId) => body.evaluateHandle((el, heldId) => {
            const witness  = {blank: 0, blankAt: null, frames: 0, missing: 0, overlap: 0, overlapAt: null};
            let   blankRun = 0, frameId, run = 0;

            const sample = () => {
                const box   = el.getBoundingClientRect(),
                      cards = [...el.querySelectorAll('.neo-board-card')].map(card => ({card, rect: card.getBoundingClientRect()}))
                          .filter(({rect}) => rect.height > 0).sort((a, b) => a.rect.top - b.rect.top);
                let covered = box.top, gap = 0, at = 0, overlaps = null;

                cards.forEach(({rect}, i) => {
                    if (i && !overlaps && rect.top < cards[i - 1].rect.bottom - 1) overlaps = [cards[i - 1], cards[i]];

                    if (rect.bottom > box.top && rect.top < box.bottom && rect.top - covered > gap) {
                        gap = rect.top - covered;
                        at  = covered - box.top
                    }

                    if (rect.bottom > box.top && rect.top < box.bottom) covered = Math.max(covered, rect.bottom)
                });

                if (box.bottom - covered > gap) {
                    gap = box.bottom - covered;
                    at  = covered - box.top
                }

                run      = overlaps ? run + 1 : 0;
                blankRun = gap >= 60 ? blankRun + 1 : 0;

                witness.frames++;
                // Where the longest blank run stood: its offset below the body's top, height, frame and scroll offset
                if (blankRun > witness.blank) {
                    witness.blank   = blankRun;
                    witness.blankAt = {at: Math.round(at), frame: witness.frames, height: Math.round(gap), scrollTop: Math.round(el.scrollTop)}
                }
                witness.overlap = Math.max(witness.overlap, run);
                if (overlaps && !witness.overlapAt) {
                    witness.overlapAt = {
                        cards    : overlaps.map(({card, rect}) => ({
                            bottom  : Math.round(rect.bottom - box.top),
                            id      : card.id.split('__card__').pop(),
                            position: getComputedStyle(card).position,
                            top     : Math.round(rect.top - box.top)
                        })),
                        frame    : witness.frames,
                        scrollTop: Math.round(el.scrollTop)
                    }
                }
                document.getElementById(heldId)?.isConnected || witness.missing++;
                frameId = requestAnimationFrame(sample)
            };

            witness.finish = async () => {
                await new Promise(resolve => requestAnimationFrame(resolve));
                cancelAnimationFrame(frameId);

                const {finish, ...result} = witness;
                return result
            };

            sample();
            return witness
        }, heldId),
        // Leaves the edge band, ends the sampler, and drops: the card lands between the cards around its slot, the column
        // stays where the drag scrolled it, and the store holds the card between those two records
        dropMidway = async ({app, body, heldId, page, storeId, witness, x}) => {
            const bodyBox = await body.boundingBox();

            await page.mouse.move(x, Math.round(bodyBox.y + bodyBox.height / 2), {steps: 8});
            await page.waitForTimeout(300);

            const frames = await witness.evaluate(w => w.finish());

            expect(frames.frames, 'the sampler ran through the hold').toBeGreaterThan(30);
            expect(frames.overlap, `no two cards overlap: ${JSON.stringify(frames.overlapAt)} of ${frames.frames} frames`).toBe(0);
            expect(frames.blank, `no blank stretch shows in the viewport: ${JSON.stringify(frames.blankAt)} of ${frames.frames} frames`).toBe(0);
            expect(frames.missing, 'the held card stays in the DOM').toBe(0);

            const [above, below] = await body.evaluate(el => {
                      const cards = [...el.querySelectorAll('.neo-board-card')].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top),
                            i     = cards.findIndex(card => card.classList.contains('neo-board-card-slot'));

                      return [cards[i - 1]?.id, cards[i + 1]?.id]
                  }),
                  // The ticket on top of the viewport: the window's stride correction moves `scrollTop`, not the view
                  topTicket = async () => ticket((await view(body)).visible.filter(id => id !== heldId)[0]),
                  shown     = await topTicket();

            expect(above && below, 'the slot sits between two cards').toBeTruthy();

            await page.mouse.up();
            await expect(page.locator('.neo-dragproxy'), 'the proxy leaves with the drop').toHaveCount(0);
            await expect.poll(() => body.evaluate((el, id) => {
                const ids = [...el.querySelectorAll('.neo-board-card')].map(card => card.id), i = ids.indexOf(id);
                return [ids[i - 1], ids[i + 1]]
            }, heldId), {message: 'the card lands between the cards it was dropped between'}).toEqual([above, below]);

            const order = async id => (await app.callMethod(storeId, 'get', [id.split('__card__').pop()])).order,
                  held  = await order(heldId);

            expect(held, 'and the store orders it between them').toBeGreaterThan(await order(above));
            expect(held).toBeLessThan(await order(below));
            await expect.poll(async () => Math.abs(await topTicket() - shown), {message: 'the column stays where the drag scrolled it'}).toBeLessThanOrEqual(2)
        };

    test('a card held at a scrolled column\'s top edge scrolls it up past its window\'s first card, and lands where it was dropped', async ({page, neuralLink}) => {
        const {body, errors} = await open(page),
              {app, storeId} = await connect(neuralLink),
              column         = body('new');

        await restAt(page, column, .5);

        const start   = await view(column),
              first   = ticket(start.rendered[0]),
              heldId  = start.pressable[1],
              bodyBox = await column.boundingBox(),
              {x}     = await grab(page, column, heldId),
              witness = await watch(page, column, heldId);

        // Held still, 8px inside the body's top edge
        await page.mouse.move(x, Math.round(bodyBox.y + 8), {steps: 8});
        await expect.poll(async () => ticket((await view(column)).visible[0]), {message: 'New scrolls up past its window\'s first card', timeout: 60000})
            .toBeLessThanOrEqual(first - 70);

        await dropMidway({app, body: column, heldId, page, storeId, witness, x});
        expect(errors).toEqual([])
    });

    test('the window\'s first card held at the bottom edge scrolls the column down past the window\'s last card, and lands where it was dropped', async ({page, neuralLink}) => {
        const {body, errors} = await open(page),
              {app, storeId} = await connect(neuralLink),
              column         = body('new');

        await restAt(page, column, .5);

        const start = await view(column),
              last  = ticket(start.rendered.at(-1)),
              // A card at the window's start: a window that had to keep its held card could not move down past it
              heldId  = start.pressable[0],
              bodyBox = await column.boundingBox(),
              {x}     = await grab(page, column, heldId),
              witness = await watch(page, column, heldId);

        await page.mouse.move(x, Math.round(bodyBox.y + bodyBox.height - 8), {steps: 8});
        await expect.poll(async () => ticket((await view(column)).visible.at(-1)), {message: 'New scrolls down past its window\'s last card', timeout: 60000})
            .toBeGreaterThanOrEqual(last + 30);

        await dropMidway({app, body: column, heldId, page, storeId, witness, x});
        expect(errors).toEqual([])
    });

    test('a card that entered a scrolled column from another scrolls it up past its window\'s first card, and lands where it was dropped', async ({page, neuralLink}) => {
        const {badge, body, errors} = await open(page),
              {app, storeId}        = await connect(neuralLink),
              column                = body('new');

        await restAt(page, column, .5);

        const start   = await view(column),
              first   = ticket(start.rendered[0]),
              heldId  = (await view(body('triage'))).pressable[0],
              bodyBox = await column.boundingBox(),
              x       = Math.round(bodyBox.x + bodyBox.width / 2);

        await grab(page, body('triage'), heldId);
        await page.mouse.move(x, Math.round(bodyBox.y + bodyBox.height / 2), {steps: 12});
        await expect(column.locator('.neo-board-card-slot'), 'the card enters New').toHaveCount(1);

        const witness = await watch(page, column, heldId);

        await page.mouse.move(x, Math.round(bodyBox.y + 8), {steps: 8});
        await expect.poll(async () => ticket((await view(column)).visible[0]), {message: 'New scrolls up past its window\'s first card', timeout: 60000})
            .toBeLessThanOrEqual(first - 70);

        await dropMidway({app, body: column, heldId, page, storeId, witness, x});
        await expect(badge('new'),    'New counts one more').toHaveText('6201');
        await expect(badge('triage'), 'Triage one less').toHaveText('1499');
        expect(errors).toEqual([])
    })
});
