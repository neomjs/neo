import {expect, test} from '@playwright/test';

/**
 * @summary The selected item's raise reads the same at every depth, centred on its slot: 2.1× its tile on a
 * desktop, 1.5× on a phone held either way. The slot is the same item measured with its selected transform switched off.
 */

const DEPTHS = [0, -965, -4500];

/**
 * @summary Boots the stock Gallery example with transitions off, selects one item and returns its measurer.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Function>} `measure(depth)` → `{ratio, offset, slotWidth}`
 */
async function bootGallery(page) {
    await page.goto('/examples/component/gallery/index.html');
    await page.addStyleTag({content: '.neo-gallery, .neo-gallery * {transition: none !important}'});
    await expect(page.locator('.neo-gallery-item.neo-selected')).toHaveCount(1);

    const id     = await page.locator('.neo-gallery').first().getAttribute('id'),
          worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));

    await worker.evaluate(id => {
        const view = Neo.get(id);
        view.selectionModel.select(view.getRecordId(view.store.getAt(4)))
    }, id);

    const camera = page.locator('.neo-gallery .camera').first(),
          item   = page.locator('.neo-gallery-item.neo-selected .neo-item-wrapper').first(),
          rect   = () => item.evaluate(node => {const r = node.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width}});

    return async depth => {
        await worker.evaluate(({depth, id}) => {Neo.get(id).translateZ = depth}, {depth, id});

        // Settled: the camera is back at rotateY(0) and the item reads the same twice, one frame apart
        await expect.poll(() => camera.evaluate(node => {
            const transform = getComputedStyle(node).transform;
            return transform === 'none' || Math.abs(parseFloat(transform.split('(')[1]) - 1) < 1e-6
        }), {message: 'the camera returned to rotateY(0)', timeout: 4000}).toBe(true);
        await expect.poll(async () => {const a = await rect(); await page.waitForTimeout(32); const b = await rect(); return Math.abs(a.width - b.width) < 0.01}).toBe(true);

        const selected = await rect();
        await item.evaluate(node => node.style.setProperty('transform', 'none', 'important'));
        const slot = await rect();
        await item.evaluate(node => node.style.removeProperty('transform'));

        return {offset: Math.hypot(selected.x - slot.x, selected.y - slot.y), ratio: selected.width / slot.width, slotWidth: slot.width}
    }
}

/**
 * @summary Boots the Gallery with transitions on, selects one item, waits for the camera, and returns a depth setter,
 * the current selected ÷ tile width `ratio()`, `sample()`, which starts recording that ratio's peak and returns its
 * `stop()`, and `settle(change)`, which runs a depth change and waits until its transition has finished.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>} `{depth, ratio, sample, settle}`
 */
async function bootLive(page) {
    await page.goto('/examples/component/gallery/index.html');
    await expect(page.locator('.neo-gallery-item.neo-selected')).toHaveCount(1);

    const id     = await page.locator('.neo-gallery').first().getAttribute('id'),
          worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs')),
          camera = page.locator('.neo-gallery .camera').first(),
          depth  = value => worker.evaluate(({id, value}) => {Neo.get(id).translateZ = value}, {id, value});

    await worker.evaluate(id => {const view = Neo.get(id); view.selectionModel.select(view.getRecordId(view.store.getAt(4)))}, id);
    await expect.poll(() => camera.evaluate(node => {
        const transform = getComputedStyle(node).transform;
        return transform === 'none' || Math.abs(parseFloat(transform.split('(')[1]) - 1) < 1e-4
    }), {message: 'the camera returned to rotateY(0)', timeout: 9000}).toBe(true);

    // Samples every frame until stopped, so the window spans the whole return however late it starts
    const sample = async () => {
        await page.evaluate(() => {
            const peak = window.raisePeak = {max: 0, running: true},
                  step = () => {
                      const selected = document.querySelector('.neo-gallery-item.neo-selected .neo-item-wrapper'),
                            tile     = document.querySelector('.neo-gallery-item:not(.neo-selected) .neo-item-wrapper');
                      if (selected && tile) peak.max = Math.max(peak.max, selected.getBoundingClientRect().width / tile.getBoundingClientRect().width);
                      peak.running && requestAnimationFrame(step)
                  };
            requestAnimationFrame(step)
        });
        return () => page.evaluate(() => {window.raisePeak.running = false; return window.raisePeak.max})
    };

    const widths = () => page.evaluate(() => ['.neo-selected', ':not(.neo-selected)'].map(state =>
        document.querySelector(`.neo-gallery-item${state} .neo-item-wrapper`).getBoundingClientRect().width)),
          ratio  = async () => {const [selected, tile] = await widths(); return (selected / tile).toFixed(3)};

    // Settled: the neighbour tile has left its old width, and both items read the same twice, 100 ms apart
    const settle = async change => {
        const [, before] = await widths();
        await change();
        await expect.poll(async () => {
            const a = await widths();
            await page.waitForTimeout(100);
            const b = await widths();
            return Math.abs(b[1] - before) > 1 && a.every((width, index) => Math.abs(width - b[index]) < 0.01)
        }, {message: 'the depth transition finished', timeout: 9000}).toBe(true)
    };

    return {depth, ratio, sample, settle}
}

for (const [label, raise, use] of [
    ['a phone, upright',   1.5, {hasTouch: true, isMobile: true, viewport: {width: 390, height: 844}}],
    ['a phone, landscape', 1.5, {hasTouch: true, isMobile: true, viewport: {width: 844, height: 390}}],
    ['a desktop',          2.1, {viewport: {width: 1440, height: 900}}]
]) {
    test.describe(`Gallery selected raise on ${label}`, () => {
        test.use(use);

        test(`rises ${raise}× its tile, centred on its slot, at every depth`, async ({page}) => {
            const measure = await bootGallery(page);

            for (const depth of DEPTHS) {
                const {offset, ratio, slotWidth} = await measure(depth);

                expect(ratio, `selected ÷ tile width at depth ${depth}`).toBeGreaterThan(raise - 0.1);
                expect(ratio, `selected ÷ tile width at depth ${depth}`).toBeLessThan(raise + 0.1);
                expect(offset, `centre offset at depth ${depth}, against 10 % of the tile width`).toBeLessThanOrEqual(slotWidth * 0.1)
            }
        })

        test(`keeps ${raise}× while the depth returns to zero, with transitions on`, async ({page}) => {
            const {depth, ratio, sample, settle} = await bootLive(page);

            for (const from of [-965, -4500]) {
                await settle(() => depth(from));

                const atFrom = await ratio(),
                      stop   = await sample();

                await settle(() => depth(0));
                const peak = await stop();

                expect(peak, `the largest selected ÷ tile ratio from ${from} back to 0 (settled: ${atFrom} at ${from}, ${await ratio()} at 0)`).toBeLessThan(raise + 0.1)
            }
        })
    })
}
