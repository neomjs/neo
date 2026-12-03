import {expect, test} from '@playwright/test';

const route = '/apps/umbra/index.html';

test('a studio refuses a damaged pin, signs actual cuts and reopens them through browser history', async ({page}) => {
    await page.goto(route + '#/studio/short-spout');
    await expect(page.locator('.umbra-studio h2')).toHaveText('The shorter spout');
    await expect(page.getByText('36 cells from target')).toBeVisible();
    const blade = page.getByRole('slider', {name: /Blade tip/}),
        depth   = page.getByRole('slider', {name: /Cut depth/}),
        apply   = page.getByRole('button', {name: 'Apply cut'}),
        save    = page.getByRole('button', {name: 'Save signed proof'});
    await blade.focus();
    await page.keyboard.press('End');
    await depth.focus();
    await page.keyboard.press('End');
    const card = page.locator('.umbra-cut-preview[data-neo-align-anchor]');
    await expect(card).toContainText(/Cat shadow · \d+ changed cells?/);
    await expect(page.getByText('This cut changes the pinned shadow.')).toBeVisible();
    await expect(apply).toBeDisabled();
    await page.getByRole('button', {name: 'Discard preview'}).click();
    await expect(depth).toHaveAttribute('aria-valuenow', '0');
    await page.getByRole('button', {name: 'Align blade to brief'}).click();
    await depth.focus();
    await page.keyboard.press('End');
    await expect(card).toContainText('Removes 921 cubic units');
    await expect(card).toContainText('shadow preserved');
    await expect.poll(() => depth.evaluate(thumb => {
        const tip = thumb.ownerDocument.querySelector('.umbra-cut-preview[data-neo-align-anchor]'),
            box   = thumb.getBoundingClientRect(),
            bench = thumb.closest('.umbra-inspector').getBoundingClientRect();
        if (!tip) return Infinity;
        const point = tip.getBoundingClientRect().left + tip.clientLeft +
            parseFloat(tip.style.getPropertyValue('--neo-align-anchor-offset'));
        const visibleCenter = (Math.max(bench.left, box.left) + Math.min(bench.right, box.right)) / 2;
        return Math.abs(point - visibleCenter)
    })).toBeLessThan(1);
    await expect(page.getByText('921 cubic units in preview')).toBeVisible();
    await apply.click();
    await expect(save).toBeEnabled();
    await page.getByRole('button', {name: 'Undo cut'}).click();
    await expect(save).toBeDisabled();
    await depth.focus();
    await page.keyboard.press('End');
    await apply.click();
    await save.click();
    await expect(page).toHaveURL(/#\/proofs$/);
    await page.reload();
    const reopen = page.getByRole('button', {name: 'Reopen The shorter spout'});
    await expect(reopen).toBeEnabled();
    await page.getByRole('link', {name: 'Try tool from The shorter spout'}).click();
    await page.getByRole('button', {name: 'Run comparison'}).click();
    await expect(page.locator('.umbra-trial-grid').getByText('3 fewer attempts')).toBeVisible();
    await expect(page.locator('.umbra-trial-grid').getByText('1 more attempt')).toHaveCount(2);
    await page.goBack();
    await reopen.click();
    await expect(page.getByText('1 accepted cut')).toBeVisible();
    await expect(save).toBeEnabled();
});

test('a narrow screen supports blade placement and invalid proof data recovers visibly', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(route + '#/studio/cats-ear');
    await expect(page.locator('.umbra-studio h2')).toHaveText('The clipped ear');
    await page.getByRole('button',{name:'Carve',exact:true}).click();
    const plate = page.locator('.umbra-working');
    await plate.scrollIntoViewIfNeeded();
    const rect = await plate.boundingBox();
    await plate.click({position: {x: rect.width * 0.31, y: rect.height * 0.22}});
    await expect(page.getByRole('slider', {name: /Cut depth/})).toHaveAttribute('aria-valuenow', '100');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.evaluate(() => localStorage.setItem('neo.apps.umbra.proof.v1.cats-ear', '{"version":1,"cuts":[false]}'));
    await page.getByRole('link', {name: 'Proofs', exact: true}).click();
    await expect(page.getByText('A damaged proof could not be reopened.')).toBeVisible();
    await expect(page.getByRole('button', {name: 'Reopen The clipped ear'})).toBeDisabled();
    await page.goto(route + '#/studio/not-a-commission');
    await expect(page).toHaveURL(/#\/commissions$/);
    await expect(page.getByRole('heading', {name: 'Commission book'})).toBeVisible();
});
