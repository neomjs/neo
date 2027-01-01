import {expect, test} from '../../fixtures.mjs';
import fs             from 'node:fs';

const
    file     = JSON.parse(fs.readFileSync(new URL('../../../../resources/examples/data/mendedYear.json', import.meta.url), 'utf8')),
    open_    = file.bugs.filter(({mended}) => mended === null),
    number   = value => value.toLocaleString('en-US'),
    renderer = 'Neo.examples.worker.mendedYear.canvas.BowlRenderer',
    route    = '/examples/worker/mendedYear/index.html?theme=neo-theme-vega-dark',
    waitOf   = ({found, mended}) => Date.parse(mended ?? file.asOf) - Date.parse(found);

/**
 * @param {Page} page
 * @returns {Worker} The one that draws
 */
const canvasWorker = page => page.workers().find(worker => worker.url().includes('/worker/Canvas'));

/**
 * @param {Page} page
 * @returns {Promise<Number|null>} The chosen bug. The card and the canvas worker name the one under the pointer first, so they can't tell
 */
const chosen = page => page.workers().find(worker => worker.url().includes('/worker/App')).evaluate(name =>
    Neo.manager.Component.items.find(({className}) => className === name).chosen, 'Neo.examples.worker.mendedYear.BowlCanvas');

/**
 * @param {Page} page
 * @returns {Promise<Object>} What the canvas worker has on the canvas
 */
const shown = page => canvasWorker(page).evaluate(name => {
    let {bugs, clock, frames, goal, shown} = Neo.ns(name);

    return {...shown, chosen: bugs[goal?.chosen]?.id ?? null, frames, isMoving: clock.animationId !== null}
}, renderer);

/**
 * @summary Opens the page and waits until the year has passed.
 * @param {Page} page
 */
async function open(page) {
    await page.goto(route);
    await expect(page.locator('.mended-year-date')).toHaveText(/^As of [23]\d December$/, {timeout: 60000});
    await expect.poll(async () => (await shown(page)).isMoving, {timeout: 30000}).toBe(false)
}

/**
 * @summary The place on the page where a crack stands, as the canvas worker draws it, on the front of the bowl.
 * @param {Page}   page
 * @param {Number} id
 * @returns {Promise<{x: Number, y: Number}>}
 */
const placeOf = (page, id) => canvasWorker(page).evaluate(([name, id]) => {
    let me                                          = Neo.ns(name),
        {ahead, eye, far, over, right, scale, x, y} = me.camera(),
        place                                       = me.whereIs({id}),
        {point}                                     = Neo.examples.worker.mendedYear.Bowl.placeOf({turn: place.turn - me.shown.turn, up: place.up}),
        [across, high, deep]                        = [right, over, ahead].map(way => way.reduce((sum, value, axis) => sum + value * (point[axis] - eye[axis]), 0));

    return {x: x + across / deep * scale * far, y: y - high / deep * scale * far}
}, [renderer, id]);

/**
 * @summary Whether the bowl rests with the crack of a bug in front. The page names the bug to the worker, asks it where the crack is, and
 * turns the bowl there with a second message. The bowl rests between the two as well.
 * @param {Page}   page
 * @param {Number} id
 * @returns {Promise<Boolean>}
 */
const restsAt = (page, id) => canvasWorker(page).evaluate(([name, id]) => {
    let me = Neo.ns(name);

    return me.clock.animationId === null && Math.abs(Math.sin((me.shown.turn - me.whereIs({id}).turn) / 2)) < 1e-6
}, [renderer, id]);

test.describe('examples/worker/mendedYear', () => {
    test.describe('for those who want no motion', () => {
        test.use({contextOptions: {reducedMotion: 'reduce'}});

        test('the page counts the rows of its file, and a finger on a crack, a key and a word lead to its bug', async ({page}) => {
            const card   = page.locator('.mended-year-bug'),
                  errors = [],
                  search = page.getByRole('textbox', {name: 'Search the bugs'});

            page.on('console',   message => message.type() === 'error' && !message.location().url.endsWith('/favicon.ico') && errors.push(message.text()));
            page.on('pageerror', error   => errors.push(String(error)));

            await open(page);

            await expect(page.locator('.mended-year-number')).toHaveText([number(file.bugs.length - open_.length), number(open_.length)]);
            await expect(page.locator('.mended-year-story')).toContainText(`${number(file.bugs.length)} bugs`);

            // The widest crack, of the bug that was open longest, stands in front once it's called
            const longest = file.bugs.reduce((a, b) => waitOf(b) > waitOf(a) ? b : a);

            await page.getByRole('button', {name: 'Show the widest crack'}).click();
            await expect(card).toContainText(longest.title);
            await expect(card.getByRole('link')).toHaveAttribute('href', `https://github.com/neomjs/neo/issues/${longest.id}`);
            await expect.poll(async () => (await shown(page)).chosen).toBe(longest.id);

            await card.getByRole('button', {name: 'Close'}).click();
            await expect(card).not.toContainText(longest.title);
            await expect.poll(async () => (await shown(page)).chosen).toBeNull();

            // Its crack still is in front, and pointing at it says the same
            const {x, y} = await placeOf(page, longest.id);

            await page.mouse.move(x, y, {steps: 4});
            await expect(card).toContainText(longest.title);
            await page.mouse.move(20, 700);
            await expect(card).not.toContainText(longest.title);

            await page.mouse.click(x, y);
            await expect.poll(() => chosen(page)).toBe(longest.id);
            await page.mouse.move(20, 700);
            await expect(card).toContainText(longest.title);

            // From bug to bug with the keys
            const next = file.bugs[file.bugs.findIndex(({id}) => id === longest.id) + 1];

            await page.locator('canvas.mended-year-bowl').focus();
            await page.keyboard.press('ArrowRight');
            await expect(card).toContainText(next.title);
            await page.keyboard.press('Escape');
            await expect(card).not.toContainText(next.title);

            // And by its number
            await search.fill(`#${open_[0].id}`);
            await expect(page.locator('.mended-year-search')).toContainText('1 bug');
            await search.press('Enter');
            await expect(card).toContainText(open_[0].title);
            await expect(card).toContainText('Still open');

            // At rest nothing is drawn
            await expect.poll(() => restsAt(page, open_[0].id)).toBe(true);

            const {frames} = await shown(page);

            await page.waitForTimeout(500);
            expect((await shown(page)).frames).toBe(frames);
            expect(errors).toEqual([])
        });

        test('the slider leads to any day of the year, and a drag turns the bowl', async ({page}) => {
            const slider = page.getByRole('slider', {name: 'Day of the year'});

            await open(page);
            await slider.press('Home');
            await expect(page.locator('.mended-year-date')).toHaveText('As of 1 January');
            await expect(page.locator('.mended-year-number')).toHaveText(['0', '0']);
            await expect(slider).toHaveAttribute('aria-valuetext', '1 January');
            await expect.poll(async () => (await shown(page)).date).toBe(0);

            await slider.press('PageUp');
            await expect(page.locator('.mended-year-date')).toHaveText('As of 31 January');

            const before = (await shown(page)).turn;

            await page.mouse.move(900, 400);
            await page.mouse.down();
            await page.mouse.move(700, 380, {steps: 6});
            await page.mouse.up();
            await expect.poll(async () => (await shown(page)).turn).toBeGreaterThan(before + .4);
            await expect(page.locator('.mended-year-date')).toHaveText('As of 31 January')
        });

        test('the card, the bowl and the numbers know what was known on the shown day', async ({page}) => {
            const card   = page.locator('.mended-year-bug'),
                  day    = time => (Date.parse(time) - Date.parse(`${file.asOf.slice(0, 4)}-01-01T00:00Z`)) / 864e5,
                  search = page.getByRole('textbox', {name: 'Search the bugs'}),
                  slider = page.getByRole('slider', {name: 'Day of the year'}),
                  // Found in January, and open for months
                  {id}   = file.bugs.find(({found, mended}) => day(found) > 5 && day(found) < 27 && day(mended ?? found) > 90);

            await open(page);

            // On its first day the bowl is whole, but a word leads to a bug of any day
            await slider.press('Home');
            await search.fill(`#${id}`);
            await expect(page.locator('.mended-year-search')).toContainText('1 bug. Enter shows it');
            await search.press('Enter');
            await expect(card).toContainText('Mended after');
            await expect(page.locator('.mended-year-date')).toHaveText(/^As of [23]\d December$/);
            await expect.poll(async () => (await shown(page)).chosen).toBe(id);

            // Back to a day on which it was open
            for (let month = 0; month < 11; month++) await slider.press('PageDown');
            await expect(page.locator('.mended-year-date')).toHaveText(/^As of [23]\d January$/);
            await expect(card).toContainText('Still open after');
            await expect(card).not.toContainText('Mended after');
            await expect.poll(async () => (await shown(page)).chosen).toBe(id);

            // And to one before anybody knew of it
            await slider.press('Home');
            await expect(card).toContainText('Show the widest crack');
            await expect(card).not.toContainText('Still open after');
            await expect.poll(async () => (await shown(page)).chosen).toBeNull()
        });

        test('a lost context comes back with the same picture', async ({page}) => {
            await open(page);

            const picture = () => page.locator('canvas.mended-year-bowl').screenshot(),
                  before  = await picture();

            const {frames} = await shown(page);

            await canvasWorker(page).evaluate(name => {
                let lose = Neo.ns(name).context.getExtension('WEBGL_lose_context');

                lose.loseContext();
                setTimeout(() => lose.restoreContext(), 200)
            }, renderer);

            await expect.poll(async () => (await shown(page)).frames).toBeGreaterThan(frames);
            await expect.poll(async () => (await shown(page)).isMoving).toBe(false);
            await expect.poll(async () => Buffer.compare(before, await picture())).toBe(0)
        });

        test('every word has its place on every page, with a bug and without', async ({page}) => {
            const crowded = () => page.locator('.mended-year').evaluate(node => {
                // Every line of a text on its own. The box of a letter is higher than the letter, by about a sixth at either end
                let range = document.createRange(),
                    lines = [...node.querySelectorAll('h1, .mended-year-story p, .mended-year-count > *, .mended-year-search input, button, a, .neo-slider')]
                        .filter(item => item.checkVisibility() && !item.querySelector('p, button'))
                        .flatMap(item => {
                            let end    = item.getBoundingClientRect().bottom,
                                isText = !item.matches('button, a, input, .neo-slider'),
                                text   = (item.innerText || item.className).slice(0, 30);

                            range.selectNodeContents(item);

                            // A long title is cut off after its first lines
                            return [...(isText ? range : item).getClientRects()].filter(({top, width}) => top < end - 2 && width > 0).map(({bottom, height, left, right, top}) => ({
                                bottom: bottom - (isText ? height / 6 : 0), item, left, right, text, top: top + (isText ? height / 6 : 0)
                            }))
                        });

                return lines.flatMap((a, index) => [
                    ...(a.left < 0 || a.top < 0 || a.right > innerWidth || a.bottom > innerHeight ? [`${a.text} leaves the page`] : []),
                    ...lines.slice(index + 1)
                        .filter(b => a.item !== b.item && a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1)
                        .map(b => `${a.text} touches ${b.text}`)
                ])
            });

            await open(page);

            for (const [width, height] of [[1280, 720], [1024, 768], [1024, 600], [844, 390], [768, 1024], [390, 844], [360, 640]]) {
                await page.setViewportSize({height, width});
                await expect.poll(crowded, `${width} × ${height}`).toEqual([]);

                await page.getByRole('button', {name: 'Show the widest crack'}).click();
                await expect(page.locator('.mended-year-title')).toBeVisible();
                await expect.poll(crowded, `${width} × ${height}, with a bug`).toEqual([]);
                await page.getByRole('button', {name: 'Close'}).click()
            }
        })
    });

    test('the year runs once the bowl stands, and stops under a hand', async ({page}) => {
        const mended = async () => Number((await page.locator('.mended-year-number').first().innerText()).replace(',', ''));

        await page.goto(route);
        await expect.poll(mended, {timeout: 60000}).toBeGreaterThan(20);

        await page.mouse.move(900, 400);
        await page.mouse.down();
        await page.mouse.move(860, 400, {steps: 3});
        await page.mouse.up();
        await expect(page.getByRole('button', {name: 'Play the year'})).toBeVisible();

        const held = await mended();

        expect(held).toBeLessThan(file.bugs.length - open_.length);
        await page.waitForTimeout(300);
        expect(await mended()).toBe(held)
    });

    test('without WebGL 2 the page says so, and the search still finds a bug', async ({page, workerErrors}) => {
        workerErrors.expect(/getContext\('webgl2'\) returned null/);

        // The canvas goes to the worker, so its answer is changed there
        page.on('worker', worker => worker.evaluate(() => {
            if (typeof OffscreenCanvas !== 'undefined') {
                let {getContext} = OffscreenCanvas.prototype;

                OffscreenCanvas.prototype.getContext = function(type, ...args) {
                    return type === 'webgl2' ? null : getContext.call(this, type, ...args)
                }
            }
        }).catch(() => {}));

        await page.goto(route);
        await expect(page.locator('.mended-year-story')).toContainText('WebGL 2', {timeout: 30000});
        await expect(page.locator('.mended-year-number')).toHaveText([number(file.bugs.length - open_.length), number(open_.length)]);
        await expect(page.locator('canvas')).toHaveCount(0);
        await page.getByRole('textbox', {name: 'Search the bugs'}).fill(`#${open_[0].id}`);
        await page.keyboard.press('Enter');
        await expect(page.locator('.mended-year-bug')).toContainText(open_[0].title)
    });

    test.describe('on a phone', () => {
        test.use({contextOptions: {reducedMotion: 'reduce'}, hasTouch: true, viewport: {height: 844, width: 390}});

        test('a tap keeps a crack, a finger turns the bowl, and two come closer', async ({page}) => {
            await open(page);

            const cdp          = await page.context().newCDPSession(page),
                  touch        = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', {touchPoints, type}),
                  {turn, zoom} = await shown(page);

            await touch('touchStart', {x: 195, y: 400});
            await touch('touchEnd');
            await expect(page.locator('.mended-year-title')).not.toBeEmpty();
            await expect.poll(async () => (await shown(page)).chosen).not.toBeNull();

            await touch('touchStart', {x: 280, y: 380});
            for (let x = 270; x > 120; x -= 15) await touch('touchMove', {x, y: 380});
            await touch('touchEnd');
            await expect.poll(async () => (await shown(page)).turn).toBeGreaterThan(turn + .4);

            await touch('touchStart', {id: 0, x: 170, y: 380}, {id: 1, x: 220, y: 380});
            for (let step = 1; step < 9; step++) await touch('touchMove', {id: 0, x: 170 - step * 8, y: 380}, {id: 1, x: 220 + step * 8, y: 380});
            await touch('touchEnd');
            await expect.poll(async () => (await shown(page)).zoom).toBeGreaterThan(zoom * 1.5)
        })
    })
});
