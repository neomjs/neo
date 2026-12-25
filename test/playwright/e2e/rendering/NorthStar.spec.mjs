import {expect, test} from '../../fixtures.mjs';

const route = '/examples/worker/northStar/index.html?theme=neo-theme-vega-dark';

/**
 * @summary Opens the page and waits until the shutter is open.
 * @param {Page} page
 */
async function open(page) {
    await page.goto(route);
    await expect(page.locator('canvas[data-drawn=true]')).toBeVisible()
}

/**
 * @param {Page} page
 * @returns {Promise<Object>} What the canvas worker has on the canvas
 */
const shown = page => page.workers().find(worker => worker.url().includes('/worker/Canvas'))
    .evaluate(() => {
        let {clock, frames, mended, shown} = Neo.examples.worker.northStar.canvas.SkyRenderer;

        return {...shown, frames, isMoving: clock.animationId !== null, mended}
    });

/**
 * @summary Points around the middle of the ring, from noon to nine o'clock, against the clock. No name lies where it begins.
 * @param {Page} page
 * @returns {Promise<{x: Number, y: Number}[]>}
 */
const quarterTurn = page => page.locator('.north-star-ring').evaluate(node => {
    let [x, y, unit] = ['--middle-x', '--middle-y', '--unit'].map(name => parseFloat(node.style.getPropertyValue(name)));

    return Array.from({length: 13}, (value, step) => ({
        x: x - unit * .3 * Math.sin(step * Math.PI / 24),
        y: y - unit * .3 * Math.cos(step * Math.PI / 24)
    }))
});

/**
 * @summary The names that touch each other or a word in the middle, or leave the page.
 * @param {Page} page
 * @returns {Promise<String[]>}
 */
const misplaced = page => page.locator('.north-star-ring').evaluate(node => {
    let range = document.createRange(),
        names = Array.from(node.querySelectorAll('.north-star-name'), name => ({...name.getBoundingClientRect().toJSON(), text: name.innerText.split('\n')[0]})),
        words = Array.from(node.querySelectorAll('.north-star-caption p, .north-star-open'), word => {
            range.selectNodeContents(word);
            return Array.from(range.getClientRects(), line => ({...line.toJSON(), text: word.innerText}))
        }).flat();

    return names.flatMap((a, index) => [
        ...(a.left < 0 || a.top < 0 || a.right > innerWidth || a.bottom > innerHeight ? [`${a.text} leaves the page`] : []),
        ...[...names.slice(index + 1), ...words]
            .filter(b => a.right > b.left && b.right > a.left && a.bottom > b.top && b.bottom > a.top)
            .map(b => `${a.text} touches ${b.text}`)
    ])
});

test.describe('examples/worker/northStar', () => {
    test('a name, a key and a hand move one year, and the sky, the slider and the words show it', async ({page}) => {
        const errors = [],
            slider   = page.getByRole('slider', {name: 'Year'}),
            year     = page.locator('.north-star-year');

        page.on('console',   message => message.type() === 'error' && !message.location().url.endsWith('/favicon.ico') && errors.push(message.text()));
        page.on('pageerror', error   => errors.push(String(error)));

        await open(page);

        const today = new Date().getFullYear();

        await expect(year).toHaveText(`AD ${today}`);
        await expect(slider).toHaveAttribute('aria-valuetext', `AD ${today}, Polaris is north`);
        expect(await shown(page)).toMatchObject({exposure: 4, isMoving: false, mended: {from: today, to: today}, year: today});

        await page.getByRole('button', {name: /^Thuban/}).click();
        await expect(year).toHaveText('2797 BC');
        await expect(page.locator('.north-star-north')).toHaveText('Thuban is north');
        await expect(slider).toHaveAttribute('aria-valuetext', '2797 BC, Thuban is north');
        await expect.poll(() => shown(page)).toMatchObject({isMoving: false, mended: {from: -2796, to: today}, year: -2796});

        await slider.press('ArrowRight');
        await expect(year).toHaveText('2747 BC');
        await expect.poll(async () => (await shown(page)).year).toBe(-2746);

        const [first, ...way] = await quarterTurn(page);

        await page.mouse.move(first.x, first.y);
        await page.mouse.down();
        for (let {x, y} of way) await page.mouse.move(x, y);
        await page.mouse.up();

        await expect.poll(async () => (await shown(page)).isMoving).toBe(false);

        // One lap takes some 25,700 years, but its middle isn't the middle of the picture
        const rest = await shown(page);

        expect(rest.year).toBeGreaterThan(-2746 + 5000);
        expect(rest.year).toBeLessThan(-2746 + 8000);
        await expect(year).toHaveText(`AD ${Math.round(rest.year)}`);

        // At rest nothing is drawn
        await page.evaluate(async () => {
            for (let frame = 0; frame < 20; frame++) await new Promise(requestAnimationFrame)
        });
        expect((await shown(page)).frames).toBe(rest.frames);
        expect(errors).toEqual([])
    });

    test('the pole walks on its own until a key leads it', async ({page}) => {
        const slider = page.getByRole('slider', {name: 'Year'}),
            now      = async () => Number(await slider.getAttribute('aria-valuenow'));

        await open(page);

        const today = await now();

        await page.getByRole('button', {name: 'Let the pole walk'}).click();
        await expect.poll(now).toBeGreaterThan(today + 200);

        await slider.press('ArrowLeft');
        await expect(page.getByRole('button', {name: 'Let the pole walk'})).toBeVisible();
        await expect.poll(async () => (await shown(page)).isMoving).toBe(false);
        expect((await shown(page)).year).toBeCloseTo(await now(), 3)
    });

    test('jumps for those who want no motion', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await open(page);

        const {frames} = await shown(page);

        await page.getByRole('button', {name: /^Alderamin/}).click();
        await expect.poll(async () => (await shown(page)).year).toBe(7539);
        expect((await shown(page)).frames).toBe(frames + 1)
    });

    test('by day the shutter opens for a moment only', async ({page}) => {
        const exposure = page.getByRole('toolbar', {name: /^Star trails/});

        await open(page);
        await expect(exposure).toBeVisible();

        await page.getByRole('button', {name: /Day/}).click();
        await expect(exposure).toBeHidden();
        await expect.poll(async () => (await shown(page)).exposure).toBe(0);

        await page.getByRole('button', {name: /Night/}).click();
        await expect(exposure).toBeVisible();
        await expect.poll(async () => (await shown(page)).exposure).toBe(4)
    });

    test('every name and every word has its place', async ({page}) => {
        await open(page);
        await expect(page.locator('.north-star-name')).toHaveCount(12);

        // Hipparchus has the longest note
        await page.workers().find(worker => worker.url().includes('/worker/App'))
            .evaluate(() => Object.values(Neo.apps)[0].mainView.getStateProvider().setData('year', -129));
        await expect(page.locator('.north-star-note')).toContainText('Hipparchus');

        for (const [width, height] of [[1280, 720], [768, 1024], [390, 844], [844, 390]]) {
            await page.setViewportSize({height, width});
            await expect.poll(() => misplaced(page), `${width} × ${height}`).toEqual([])
        }
    });

    test.describe('on a phone', () => {
        test.use({hasTouch: true, viewport: {height: 844, width: 390}});

        test('a finger turns the pole', async ({page}) => {
            await open(page);

            const cdp           = await page.context().newCDPSession(page),
                touch           = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', {touchPoints, type}),
                [first, ...way] = await quarterTurn(page),
                before          = (await shown(page)).year;

            await touch('touchStart', first);
            for (let point of way) await touch('touchMove', point);
            await touch('touchEnd');

            await expect.poll(async () => (await shown(page)).year).toBeGreaterThan(before + 5000)
        })
    })
});
