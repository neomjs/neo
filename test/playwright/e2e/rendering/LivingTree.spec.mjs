import {expect, test}                         from '../../fixtures.mjs';
import fs                                     from 'node:fs';
import {attachPageSharedAppWorker}            from '../../sharedWorkerAppWorker.mjs';
import {countPixelsUnlikeDominant, decodePng} from '../utils/pngPixels.mjs';

/**
 * @summary The living tree of `examples/worker/livingTree` in a real browser: it grows on load, winds along the years with the keys,
 * names the light one clicks, and stands as one tree behind two windows of the desk.
 *
 * What the page has to say is counted from the file of the tree itself. `TreeState.pace` is set low, so no test waits for the growth a
 * visitor sees, and only the test of that growth asks for motion at all: a runner without a GPU draws each frame slowly.
 */
const
    file      = JSON.parse(fs.readFileSync(new URL('../../../../resources/examples/data/livingTree.json', import.meta.url), 'utf8')),
    // hides what stands on the picture, and the focus ring of a canvas, so two windows can be compared pixel by pixel
    hideWords = 'canvas.living-tree-canvas {outline: none !important} .living-tree > :not(canvas), .living-tree > :not(canvas) * {visibility: hidden !important}',
    route     = '/examples/worker/livingTree/index.html?theme=neo-theme-vega-dark',
    rows      = file.numbers.length,
    openRows  = file.open.filter(days => days < 0).length,
    number    = value => value.toLocaleString('en-US'),
    // the file counts on from the row before
    sumUpTo   = (values, index) => values.slice(0, index + 1).reduce((total, gap) => total + gap, 0),
    dayText   = day => new Date(Date.parse(file.first) + day * 864e5).toLocaleDateString('en-GB', {day: 'numeric', month: 'long', timeZone: 'UTC', year: 'numeric'}),
    lastDay   = dayText(sumUpTo(file.days, rows - 1));

/**
 * @summary What the card has to say about the light of a row.
 * @param {Number} index
 * @returns {{id: Number, kind: String, opened: String, path: String}}
 */
const ticketOf = index => {
    const author = file.authors[file.by[index]],
          isPull = !['I', 'i'].includes(file.marks[index]),
          name   = file.team[author];

    return {
        id    : sumUpTo(file.numbers, index),
        kind  : isPull ? 'Pull request' : 'Ticket',
        opened: `Opened by ${name ? `${name}, an AI maintainer,` : author} on ${dayText(sumUpTo(file.days, index))}`,
        path  : isPull ? 'pull' : 'issues'
    }
};

/**
 * @summary Opens the page, lets the tree grow fast, and hands out the App Worker of the page, where the desk and the tree live.
 * @param {Object} data
 * @param {import('@playwright/test').Browser} data.browser
 * @param {import('@playwright/test').Page}    data.page
 * @returns {Promise<Object>} A handle with the `evaluate` of a Playwright worker
 */
const openTree = async ({browser, page}) => {
    await page.goto(route);
    await expect(page.locator('canvas.living-tree-canvas')).toBeVisible({timeout: 30000});

    const appWorker = await attachPageSharedAppWorker({browser, page});

    await appWorker.evaluate(() => {Neo.examples.worker.livingTree.TreeState.pace = 600});

    return appWorker
};

/**
 * @summary What the renderer says about itself: its frames, uploads, camera and windows.
 * @param {Object} appWorker
 * @returns {Promise<Object>}
 */
const readStats = appWorker => appWorker.evaluate(() => {
    const desk    = Neo.examples.worker.livingTree.DeskCoordinator,
          carrier = desk.getCarrierWindow();

    return carrier.canvas.renderer.getStats({canvasId: desk.sceneId, windowId: carrier.windowId})
});

/**
 * @param {Object} appWorker
 * @returns {Promise<{chosen: Number|null, growing: Boolean, time: Number}>}
 */
const readState = appWorker => appWorker.evaluate(() => {
    const state = Neo.examples.worker.livingTree.TreeState;

    return {chosen: state.getData('chosen'), growing: state.getData('isGrowing'), time: state.getData('time')}
});

/**
 * @summary Waits until the tree is grown up and no frame is owed any more.
 * @param {Object} appWorker
 * @returns {Promise<void>}
 */
const atRest = async appWorker => {
    await expect.poll(async () => (await readState(appWorker)).time, {timeout: 20000}).toBe(1);
    // frames can still queue for seconds after the last change on a slow GPU
    await expect.poll(async () => (await readStats(appWorker)).owed, {timeout: 30000}).toBe(false)
};

/**
 * @summary Keeps every count of lights the page shows, in the order shown: a tree that is there at once shows one, a growing one many.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<void>}
 */
const recordCounts = page => page.addInitScript(() => {
    globalThis.counts = [];

    new MutationObserver(() => {
        const found = document.querySelector('.living-tree-count')?.textContent.match(/([\d,]+) lights/),
              count = found && Number(found[1].replaceAll(',', ''));

        count && count !== globalThis.counts.at(-1) && globalThis.counts.push(count)
    }).observe(document, {characterData: true, childList: true, subtree: true})
});

/**
 * @summary The first of some places of the canvas that has a light under it, as the renderer picks it.
 * @param {Object}   appWorker
 * @param {Object[]} places `{x, y}` each, from the corner of the canvas
 * @returns {Promise<{index: Number, x: Number, y: Number}|null>}
 */
const pickFirst = (appWorker, places) => appWorker.evaluate(async places => {
    const {canvas, windowId} = Neo.examples.worker.livingTree.DeskCoordinator.getCarrierWindow();

    for (const {x, y} of places) {
        const index = await canvas.renderer.pick({canvasId: canvas.id, windowId, x, y});

        if (index >= 0) {
            return {index, x, y}
        }
    }

    return null
}, places);

/**
 * @summary Puts a browser window on the hidden screen.
 * @param {import('@playwright/test').Page} page
 * @param {Object} bounds
 * @returns {Promise<void>}
 */
const placeWindow = async (page, bounds) => {
    const cdp        = await page.context().newCDPSession(page),
          {windowId} = await cdp.send('Browser.getWindowForTarget');

    await cdp.send('Browser.setWindowBounds', {bounds, windowId});
    await cdp.detach()
};

/**
 * @summary Where the desk has the windows: the canvas in its page, and the part of the desktop it covers. The first window comes first.
 * @param {Object} appWorker
 * @returns {Promise<Object[]>}
 */
const readPlaces = appWorker => appWorker.evaluate(() => {
    const {ownerWindowId, windows} = Neo.examples.worker.livingTree.DeskCoordinator;

    return [...windows.values()].sort((a, b) => (b.windowId === ownerWindowId) - (a.windowId === ownerWindowId))
        .map(({canvasRect: {x, y}, viewRect}) => ({canvasRect: {x, y}, viewRect}))
});

/**
 * @summary Moves the second window and waits until the desk knows where both lie, as the windows themselves report it.
 * @param {Object} data
 * @param {Object} data.appWorker
 * @param {import('@playwright/test').Page} data.page
 * @param {import('@playwright/test').Page} data.popup
 * @param {Object} data.bounds
 * @returns {Promise<void>}
 */
const movePopup = async ({appWorker, bounds, page, popup}) => {
    const originOf = target => target.evaluate(() => ({x: screenX, y: screenY + outerHeight - innerHeight}));

    await placeWindow(popup, bounds);
    await popup.evaluate(() => Neo.main.addon.WindowPosition.publishGeometry());

    await expect.poll(async () => {
        const [a, b] = await readPlaces(appWorker),
              [c, d] = [await originOf(page), await originOf(popup)];

        return [b.viewRect.x - a.viewRect.x - (d.x - c.x), b.viewRect.y - a.viewRect.y - (d.y - c.y), d.x - c.x]
    }).toEqual([0, 0, bounds.left - (await originOf(page)).x])
};

/**
 * @param {Object[]} places As of {@link readPlaces}
 * @returns {{height: Number, width: Number, x: Number, y: Number}} The part of the desktop that both windows cover
 */
const overlapOf = ([{viewRect: a}, {viewRect: b}]) => {
    const x = Math.max(a.x, b.x),
          y = Math.max(a.y, b.y);

    return {height: Math.min(a.y + a.height, b.y + b.height) - y, width: Math.min(a.x + a.width, b.x + b.width) - x, x, y}
};

/**
 * @summary Waits until both windows show the same pixels where they lie over each other, with the tree in them.
 * @param {Object}   appWorker
 * @param {Array}    pages   The first window, then the second one
 * @param {String}   message
 * @returns {Promise<void>}
 */
const expectSamePixels = async (appWorker, pages, message) => {
    let picture;

    await expect.poll(async () => {
        const places = await readPlaces(appWorker),
              area   = overlapOf(places),
              shots  = await Promise.all(pages.map((page, i) => {
                  const {canvasRect, viewRect} = places[i];

                  return page.screenshot({clip: {height: area.height, width: area.width, x: canvasRect.x + area.x - viewRect.x, y: canvasRect.y + area.y - viewRect.y}, style: hideWords})
              })),
              [a, b] = shots.map(decodePng);

        picture = shots[0];

        let differ = a.pixels.length === b.pixels.length ? 0 : Infinity;

        for (let i = 0; i < a.pixels.length; i++) {
            differ += a.pixels[i] !== b.pixels[i]
        }

        return {differ, isLarge: area.width > 300 && area.height > 300}
    }, {message, timeout: 20000}).toEqual({differ: 0, isLarge: true});

    expect(countPixelsUnlikeDominant(picture).unlike, `${message}: and the area shows the tree`).toBeGreaterThan(5000)
};

test.describe('examples/worker/livingTree', () => {
    test.setTimeout(60000);

    let appWorker;

    test.afterEach(async () => {
        await appWorker?.close();
        appWorker = null
    });

    test('the tree grows on load into all of its lights, and then draws nothing', async ({browser, page}) => {
        await recordCounts(page);
        appWorker = await openTree({browser, page});

        await expect(page.locator('.living-tree-count')).toContainText(`${number(rows)} lights`, {timeout: 20000});
        await expect(page.locator('.living-tree-count .living-tree-open')).toHaveText(`${number(openRows)} still open`);
        await expect(page.locator('.living-tree-date')).toHaveText(lastDay);

        const counts = await page.evaluate(() => globalThis.counts);

        expect(counts.length, 'the lights came one after another').toBeGreaterThan(3);
        expect(counts).toEqual([...counts].sort((a, b) => a - b));
        expect(counts.at(-1)).toBe(rows);

        await atRest(appWorker);

        const {frames} = await readStats(appWorker);

        // wall-clock-under-test: a second in which no frame may be drawn
        await page.waitForTimeout(1000);
        expect((await readStats(appWorker)).frames).toBe(frames)
    });

    test.describe('for those who want no motion', () => {
        test.use({contextOptions: {reducedMotion: 'reduce'}});

        test('the tree is complete at once, and letting it grow keeps it so', async ({browser, page}) => {
            await recordCounts(page);
            appWorker = await openTree({browser, page});

            await expect(page.locator('.living-tree-count')).toContainText(`${number(rows)} lights`, {timeout: 20000});
            await page.getByRole('button', {name: 'Let it grow'}).click();
            await atRest(appWorker);

            expect(await page.evaluate(() => globalThis.counts)).toEqual([rows]);
            expect((await readState(appWorker)).growing).toBe(false)
        });

        test('the slider winds the tree back and forth with the keys', async ({browser, page}) => {
            appWorker = await openTree({browser, page});

            const count  = page.locator('.living-tree-count'),
                  date   = page.locator('.living-tree-date'),
                  slider = page.getByRole('slider', {name: 'The day that is shown'});

            await expect(count).toContainText(`${number(rows)} lights`, {timeout: 20000});
            await expect(slider).toHaveAttribute('aria-valuetext', lastDay);

            await slider.focus();
            await page.keyboard.press('Home');
            await expect(count).toBeHidden();
            await expect(date).toHaveText(dayText(file.days[0]));
            await expect(slider).toHaveAttribute('aria-valuetext', dayText(file.days[0]));

            // a page up or down is a twentieth of all rows
            for (const [key, share] of [['PageUp', .05], ['PageUp', .1], ['PageDown', .05], ['End', 1]]) {
                const born = Math.round(share * rows);

                await page.keyboard.press(key);
                await expect(count).toContainText(`${number(born)} lights`);
                await expect(date).toHaveText(dayText(sumUpTo(file.days, born - 1)))
            }
        });

        test('a click on a light names its ticket and links to it, and a drag does not', async ({browser, page}) => {
            appWorker = await openTree({browser, page});

            await expect(page.locator('.living-tree-count')).toContainText(`${number(rows)} lights`, {timeout: 20000});
            await atRest(appWorker);

            // a light is looked for in the crown, right of the words
            const box    = await page.locator('canvas.living-tree-canvas').boundingBox(),
                  card   = page.locator('.living-tree-card'),
                  crown  = Array.from({length: 325}, (_, i) => ({x: 600 + i % 25 * 20, y: 200 + Math.floor(i / 25) * 20})),
                  light  = await pickFirst(appWorker, crown),
                  ticket = ticketOf(light.index);

            await expect(card).toBeHidden();
            await page.mouse.click(box.x + light.x, box.y + light.y);
            await expect(card.getByRole('heading', {level: 2})).toContainText(`${ticket.kind} #${ticket.id}`);
            await expect(card).toContainText(ticket.opened);
            await expect(card.getByRole('link', {name: 'Read it on GitHub'}))
                .toHaveAttribute('href', `https://github.com/neomjs/neo/${ticket.path}/${ticket.id}`);

            await card.getByRole('button', {name: 'Close'}).click();
            await expect(card).toBeHidden();

            // the same light, but the pointer goes away and comes back 6 px short of it: a drag, which turns the tree
            const {yaw} = (await readStats(appWorker)).camera;

            await page.mouse.move(box.x + light.x, box.y + light.y);
            await page.mouse.down();
            await page.mouse.move(box.x + light.x + 60, box.y + light.y, {steps: 6});
            await page.mouse.move(box.x + light.x + 6, box.y + light.y, {steps: 6});
            await page.mouse.up();
            await expect.poll(async () => (await readStats(appWorker)).camera.yaw).toBeGreaterThan(yaw);
            expect(await pickFirst(appWorker, [{x: light.x + 6, y: light.y}]), 'the drag ended on a light').not.toBeNull();

            // wall-clock-under-test: a click that the drag ends with gets the time to arrive
            await page.waitForTimeout(500);
            await expect(card).toBeHidden();
            expect((await readState(appWorker)).chosen).toBeNull()
        })
    });

    test.describe('on a desk with two windows', () => {
        test.use({contextOptions: {reducedMotion: 'reduce'}, viewport: null});

        test('two windows show one tree, which stays where it is while a window moves', async ({browser, page}) => {
            const main = {height: 860, left: 40, top: 40, width: 1200};

            await placeWindow(page, main);
            appWorker = await openTree({browser, page});
            await atRest(appWorker);

            const [popup] = await Promise.all([
                page.waitForEvent('popup'),
                page.getByRole('button', {name: 'Open a second window'}).click()
            ]);

            await expect(popup.locator('canvas.living-tree-canvas')).toBeVisible({timeout: 30000});
            await expect.poll(async () => (await readStats(appWorker)).windows?.length, {timeout: 15000}).toBe(2);

            // over the right half of the first window
            await movePopup({appWorker, bounds: {left: main.left + 600, top: main.top + 80}, page, popup});
            await expectSamePixels(appWorker, [page, popup], 'on arrival');
            await atRest(appWorker);

            const frame  = await appWorker.evaluate(() => Neo.examples.worker.livingTree.DeskCoordinator.frame),
                  before = decodePng(await page.screenshot({style: hideWords})).pixels;

            await movePopup({appWorker, bounds: {left: main.left + 360, top: main.top + 140}, page, popup});

            expect(await appWorker.evaluate(() => Neo.examples.worker.livingTree.DeskCoordinator.frame)).toEqual(frame);
            await expectSamePixels(appWorker, [page, popup], 'after the second window moved');
            expect(decodePng(await page.screenshot({style: hideWords})).pixels.equals(before), 'the tree did not move').toBe(true);

            const {yaw} = (await readStats(appWorker)).camera;

            await popup.mouse.move(260, 300);
            await popup.mouse.down();
            await popup.mouse.move(360, 300, {steps: 6});
            await popup.mouse.up();
            await expect.poll(async () => (await readStats(appWorker)).camera.yaw).toBeGreaterThan(yaw + .3);

            await expectSamePixels(appWorker, [page, popup], 'after a drag in the second window');
            expect(decodePng(await page.screenshot({style: hideWords})).pixels.equals(before), 'the first window turned too').toBe(false);

            // day follows into the second window, and both show the same day
            const {frames} = await readStats(appWorker);

            await page.locator('.living-tree-themes').click();
            await expect(popup.locator('.living-tree')).toHaveClass(/neo-theme-vega-light/);
            await expect.poll(async () => (await readStats(appWorker)).frames).toBeGreaterThan(frames);
            await expectSamePixels(appWorker, [page, popup], 'by day');
            expect((await readStats(appWorker)).uploads).toBe(1);

            // the tree goes on without the second window, and nothing is uploaded again
            await popup.close();
            await expect.poll(async () => (await readStats(appWorker)).windows.length).toBe(1);
            expect((await readStats(appWorker)).uploads).toBe(1)
        })
    });

    test.describe('on a phone', () => {
        test.use({contextOptions: {reducedMotion: 'reduce'}, hasTouch: true, viewport: {height: 844, width: 390}});

        test('there is no second window to open, and a finger turns the tree', async ({browser, page}) => {
            appWorker = await openTree({browser, page});

            await expect(page.locator('.living-tree-count')).toContainText(`${number(rows)} lights`, {timeout: 20000});
            await atRest(appWorker);

            const button = page.locator('.living-tree-window-button');

            await expect(button).toHaveCount(1);
            await expect(button).toBeHidden();

            const cdp   = await page.context().newCDPSession(page),
                  touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', {touchPoints, type}),
                  {yaw} = (await readStats(appWorker)).camera;

            await touch('touchStart', {x: 120, y: 450});
            for (let x = 135; x <= 270; x += 15) await touch('touchMove', {x, y: 450});
            await touch('touchEnd');

            await expect.poll(async () => (await readStats(appWorker)).camera.yaw).toBeGreaterThan(yaw + .3)
        })
    })
});
