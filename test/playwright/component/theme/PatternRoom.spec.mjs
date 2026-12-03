import {expect, test} from '@playwright/test';
import {readFile}     from 'node:fs/promises';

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
        await expect(slider).toHaveAttribute('aria-valuenow', '9');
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

    const field  = page.locator('.neo-sliderfield').filter({has: slider}),
          read   = () => slider.evaluate(node => getComputedStyle(node).getPropertyValue('--neo-slider-thumb-border-radius').trim()),
          worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));

    await expect.poll(read).toBe('9999px');
    const fieldId = await field.getAttribute('id');
    await worker.evaluate(id => {Neo.get(id).theme = 'neo-theme-neo-dark'}, fieldId);
    await page.getByRole('button', {name: /^Theme: /}).click();
    await page.getByRole('menuitemradio', {name: 'Amber Thread Light'}).click();
    await expect(view).toHaveClass(/neo-theme-emmy-light/);
    await expect(field).toHaveClass(/neo-theme-neo-dark/);
    await expect.poll(read).toBe('9999px');
    await worker.evaluate(id => {Neo.get(id).theme = null}, fieldId);
    await expect.poll(read).toBe('2px 8px')
});

test('a keyboard download hands off the edited repeat and actual yarns without exporting screen zoom', async ({page}) => {
    await page.setViewportSize({width: 390, height: 840});
    await page.goto(app + '?theme=neo-theme-emmy-dark');

    const draft  = '1000000011110101',
          cells  = page.locator('.pattern-crossing'),
          button = page.getByRole('button', {name: 'Download loom draft', exact: true});

    await expect(cells).toHaveCount(16);
    for (let index = 0; index < draft.length; index++) {
        const cell = cells.nth(index),
              want = String(draft[index] === '1');
        if (await cell.getAttribute('aria-pressed') !== want) {
            await cell.click();
            await expect(cell).toHaveAttribute('aria-pressed', want)
        }
    }

    await page.locator('input[type=checkbox]').check();
    await expect(page.locator('.pattern-specimen-foot')).toHaveClass(/pattern-yarns-reversed/);
    const [warp, weft, tracer] = await page.locator('.pattern-yarn-key').evaluateAll(keys => {
        const canvas = document.createElement('canvas'),
              ctx    = canvas.getContext('2d', {willReadFrequently: true});
        canvas.width = canvas.height = 1;
        return keys.map(key => {
            ctx.fillStyle = getComputedStyle(key, '::before').backgroundColor;
            ctx.fillRect(0, 0, 1, 1);
            return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3).join(',')
        })
    });

    async function downloadText() {
        await button.focus();
        const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
        expect(download.suggestedFilename()).toBe('pattern-room-edited-twill.wif');
        return readFile(await download.path(), 'utf8')
    }

    const text     = await downloadText(),
          sections = Object.fromEntries(text.trimEnd().split('\r\n\r\n').map(block => {
              const [name, ...lines] = block.split('\r\n');
              return [name, lines]
          }));

    expect(text.startsWith('[WIF]\r\nVersion=1.1\r\n')).toBe(true);
    expect(sections['[WEAVING]']).toEqual(['Shafts=4', 'Treadles=4', 'Rising Shed=true']);
    expect(sections['[THREADING]']).toEqual(['1=1', '2=2', '3=3', '4=4']);
    expect(sections['[TIEUP]']).toEqual(['1=1', '3=1,2,3,4', '4=2,4']);
    expect(sections['[TREADLING]']).toEqual(['1=1', '2=2', '3=3', '4=4']);
    expect(sections['[COLOR TABLE]']).toEqual(['1=' + weft, '2=' + warp, '3=' + tracer]);
    expect(sections['[WARP COLORS]']).toEqual(['1=2', '2=2', '3=2', '4=3']);
    expect(sections['[WEFT]']).toContain('Color=1');
    expect(text).not.toMatch(/^(?:Spacing|Thickness)=/m);

    await page.getByRole('slider').focus();
    await page.keyboard.press('End');
    await expect(page.getByRole('slider')).toHaveAttribute('aria-valuenow', '14');
    expect(await downloadText()).toBe(text);
    await expect(page.getByText('7 of 16 raised')).toBeVisible()
});
