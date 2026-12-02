import {expect, test} from '@playwright/test';

const app = '/examples/theme/patternRoom/index.html';

/**
 * @summary Reads the four paint layers independently so changing one crossing cannot pass by repainting
 * the whole draft with a different preset.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String[]>}
 */
function warpRows(page) {
    return page.locator('.pattern-warp-row').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).backgroundImage))
}

for (const scheme of ['light', 'dark']) {
    test(`a ${scheme} sample follows a keyboard edit, spacing and yarns, and survives a scheme change`, async ({page}) => {
        await page.emulateMedia({colorScheme: scheme, reducedMotion: 'reduce'});
        await page.setViewportSize({width: scheme === 'dark' ? 390 : 1280, height: 840});
        await page.goto(app);

        const view     = page.locator('.pattern-room'),
              swatch   = page.getByRole('img', {name: 'Woven cloth from the current four-by-four draft'}),
              crossing = page.getByRole('button', {name: 'Pick 1, warp 1', exact: true}),
              preset   = page.getByText('Basket', {exact: true}),
              slider   = page.getByRole('slider'),
              theme    = page.getByRole('button', {name: /^Theme: /});

        await expect(view).toHaveClass(new RegExp('neo-theme-emmy-' + scheme));
        await expect(swatch).toBeVisible();
        await expect(page.locator('.pattern-crossing')).toHaveCount(16);
        const twill = await warpRows(page);
        expect(twill).toHaveLength(4);
        expect(twill.every(row => row.startsWith('linear-gradient'))).toBe(true);

        await page.getByText('Plain', {exact: true}).click();
        await expect.poll(() => warpRows(page)).not.toEqual(twill);
        const plain = await warpRows(page);
        await preset.click();
        await expect.poll(() => warpRows(page)).not.toEqual(plain);
        const basket = await warpRows(page);
        await crossing.focus();
        await page.keyboard.press('Space');
        await expect(crossing).toHaveAttribute('aria-pressed', 'false');
        await expect.poll(async () => (await warpRows(page))[0]).not.toBe(basket[0]);
        expect((await warpRows(page)).slice(1)).toEqual(basket.slice(1));
        await expect(page.getByText('7 of 16 raised')).toBeVisible();

        await slider.focus();
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('.pattern-warp-row').first()).toHaveCSS('background-size', '36px 100%');
        const yarns = await warpRows(page);
        await page.locator('input[type=checkbox]').check();
        await expect(swatch).toHaveClass(/pattern-yarns-reversed/);
        await expect.poll(() => warpRows(page)).not.toEqual(yarns);

        await theme.click();
        await page.getByRole('menuitemradio', {name: 'Amber Thread ' + (scheme === 'light' ? 'Dark' : 'Light')}).click();
        await expect(view).toHaveClass(new RegExp('neo-theme-emmy-' + (scheme === 'light' ? 'dark' : 'light')));
        await expect(crossing).toHaveAttribute('aria-pressed', 'false');
        await expect(slider).toHaveValue('9');
        await expect(swatch).toHaveClass(/pattern-yarns-reversed/);
        await page.getByRole('button', {name: 'Restore draft'}).click();
        await expect(crossing).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByRole('heading', {name: 'Basket weave'})).toBeVisible();
        const overflow = await view.evaluate(node => node.scrollWidth - node.clientWidth);
        expect(overflow).toBeLessThanOrEqual(1)
    })
}

test('a configured launch theme and a nested stock slider keep their own thumb shape', async ({page}) => {
    await page.goto(app + '?theme=neo-theme-neo-dark');
    const view = page.locator('.pattern-room'), slider = page.getByRole('slider');
    await expect(view).toHaveClass(/neo-theme-neo-dark/);

    const field  = page.locator('.neo-rangefield').filter({has: slider}),
          read   = () => slider.evaluate(node => getComputedStyle(node).getPropertyValue('--neo-rangefield-thumb-border-radius').trim()),
          worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));

    await expect.poll(read).toBe('50%');
    const fieldId = await field.getAttribute('id');
    await worker.evaluate(id => {Neo.get(id).theme = 'neo-theme-neo-dark'}, fieldId);
    await page.getByRole('button', {name: /^Theme: /}).click();
    await page.getByRole('menuitemradio', {name: 'Amber Thread Light'}).click();
    await expect(view).toHaveClass(/neo-theme-emmy-light/);
    await expect(field).toHaveClass(/neo-theme-neo-dark/);
    await expect.poll(read).toBe('50%');
    await worker.evaluate(id => {Neo.get(id).theme = null}, fieldId);
    await expect.poll(read).toBe('2px 8px')
});
