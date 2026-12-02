import {expect, test} from '@playwright/test';

const route  = '/examples/component/marblingRoom/index.html',
      papers = Array.from({length: 240}, (_, index) => ({
          id    : index + 1, series: 'Comb ' + (index % 12 + 1), ink: 'Test ink',
          colors: ['#223344', '#556677', '#8899aa', '#bbccdd', '#eeffff'], pull: 1 + Math.floor(index / 60),
          note  : 'Edition fixture', sheet: 'sheet-01.webp', column: index % 5, row: Math.floor(index / 5) % 4
      }));

/** @summary Serves the edition boundary in-process, including a retryable first-load failure. */
async function serveEdition(context, failFirst=false) {
    let failed = false;
    await context.route('https://raw.githubusercontent.com/neomjs/pages/**/marbling-room/**', async request => {
        if (!request.request().url().endsWith('/catalog.json')) {
            return request.fulfill({contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="3" height="2"/>'})
        }
        if (failFirst && !failed) {
            failed = true;
            return request.fulfill({status: 503})
        }
        return request.fulfill({json: papers})
    })
}

test('one projection per print and selection survives changing 3D arrangement', async ({page, context}) => {
    await serveEdition(context);
    await page.goto(route + '?paper=240');
    const label = page.locator('.marbling-register'), wall = page.locator('.neo-gallery'), coil = page.locator('.neo-helix');
    await expect(label).toContainText('Paper 240 / 240');
    await expect(wall.locator('.neo-gallery-item')).toHaveCount(240);
    await page.getByRole('button', {name: 'Next paper'}).click();
    await expect(label).toContainText('Paper 001 / 240');
    await expect(wall.locator('.neo-selected .marbling-slip-title span')).toHaveText('001');
    await page.getByRole('button', {name: 'Helix', exact: true}).click();
    await expect(coil.locator('.neo-helix-item')).toHaveCount(240);
    await expect(coil.locator('.neo-selected .marbling-slip-title span')).toHaveText('001');
    await expect.poll(() => coil.locator('.neo-helix-item').first().evaluate(node => node.style.transform)).toMatch(/^matrix3d\(/);
    await coil.focus();
    await page.keyboard.press('ArrowRight');
    await expect(label).toContainText('Paper 002 / 240');
    await page.getByRole('button', {name: 'Gallery', exact: true}).click();
    await expect(wall.locator('.neo-selected .marbling-slip-title span')).toHaveText('002');
    await page.getByRole('button', {name: 'Helix', exact: true}).click();
    await expect(coil.locator('.neo-helix-item')).toHaveCount(240);
    await expect(coil.locator('.neo-selected .marbling-slip-title span')).toHaveText('002')
});

test('a failed edition load can be retried on a phone opening directly in Helix', async ({page, context}) => {
    await serveEdition(context, true);
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(route + '?view=helix&paper=18');
    await expect(page.getByRole('status')).toContainText('could not be opened');
    await page.getByRole('button', {name: 'Retry collection'}).click();
    await expect(page.locator('.marbling-register')).toContainText('Paper 018');
    await expect(page.locator('.neo-helix .neo-helix-item')).toHaveCount(240);
    await page.getByRole('button', {name: 'Previous paper'}).click();
    await expect(page.locator('.marbling-register')).toContainText('Paper 017');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
});

test('the inside panorama flips the print faces and restores the adjusted outside view', async ({page, context}) => {
    await serveEdition(context);
    await page.goto(route + '?view=helix&paper=83');
    const coil  = page.locator('.neo-helix'), flip = page.getByRole('button', {name: 'Flip cards'}),
          range = page.getByRole('slider', {name: /Back opacity/}), front = page.getByRole('slider', {name: /Front opacity/}),
          pose  = () => coil.locator('.neo-helix-item').first().evaluate(node => node.style.transform);
    await expect(coil.locator('.neo-selected .marbling-slip-title span')).toHaveText('083');
    await range.focus();
    await page.keyboard.press('End');
    await expect.poll(() => coil.locator('.neo-helix-item').evaluateAll(nodes =>
        nodes.every(node => Number(node.style.opacity) === 1))).toBe(true);
    const previous = await pose();
    await flip.click();
    await expect(flip).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(pose).not.toBe(previous);
    await flip.click();
    await expect.poll(pose).toBe(previous);
    await page.getByRole('button', {name: 'Enter panorama'}).click();
    await expect(flip).toHaveAttribute('aria-pressed', 'true');
    await expect(front).toHaveValue('5');
    await expect(range).toHaveValue('95');
    await expect.poll(() => coil.locator('.neo-helix-item').evaluateAll(nodes => {
        const sorted = nodes.map(node => ({z: new DOMMatrixReadOnly(node.style.transform).m43, ink: +node.style.opacity}))
            .sort((a,b) => a.z-b.z);
        return [Math.round(sorted[0].ink * 100), Math.round(sorted.at(-1).ink * 100)]
    })).toEqual([95, 5]);
    await expect.poll(pose).not.toBe(previous);
    await page.getByRole('button', {name: 'Restore view'}).click();
    await expect(flip).toHaveAttribute('aria-pressed', 'false');
    await expect(range).toHaveValue('100');
    await expect(front).toHaveValue('100');
    await expect.poll(pose).toBe(previous)
});
