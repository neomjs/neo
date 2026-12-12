import {expect, test} from '../../fixtures.mjs';

const OWN    = 'tooltip-departure-own-1',
      SHARED = 'tooltip-departure-shared-1';

test.beforeEach(async ({page}) => {
    await page.goto('test/playwright/component/apps/tooltip-departure/index.html');
    await expect(page.locator('#' + SHARED)).toBeVisible()
});

test('the decorated side faces the target and the point follows its center after a lateral shift', async ({page}) => {
    const tip    = page.locator('.neo-tooltip'),
          target = page.locator('#' + OWN),
          app    = page.workers().find(worker => worker.url().includes('/worker/App.mjs'));

    await target.focus();
    await expect(tip).toBeVisible();
    for (const [side, edgeAlign, vertical] of [
        ['bottom', 't-b', true], ['top', 'b-t', true], ['right', 'l-r', false], ['left', 'r-l', false]
    ]) {
        await app.evaluate(async ({edgeAlign, id, vertical}) => {
            await Neo.getComponent(id)._tooltip.alignTo({edgeAlign, offset: vertical ? [12, 0] : [0, 6]})
        }, {edgeAlign, id: OWN, vertical});
        await expect(tip).toHaveAttribute('data-neo-align-anchor', side);

        const box    = await target.boundingBox(),
              center = vertical ? box.x + box.width / 2 : box.y + box.height / 2,
              offset = await tip.evaluate((node, vertical) => {
                  const rect  = node.getBoundingClientRect(),
                        style = getComputedStyle(node, '::after');
                  return {
                      clip : style.clipPath,
                      depth: parseFloat(vertical ? style.height : style.width),
                      point: (vertical ? rect.x + node.clientLeft : rect.y + node.clientTop) +
                          parseFloat(node.style.getPropertyValue('--neo-align-anchor-offset'))
                  }
              }, vertical);
        expect(offset.clip).toContain('polygon(');
        expect(offset.depth).toBeGreaterThan(0);
        expect(Math.abs(center - offset.point)).toBeLessThan(1)
    }

    await page.keyboard.press('Escape');
    await expect(tip).toHaveCount(0)
});

test('a shared tooltip drops the arrow when the next target uses a plain hint', async ({page}) => {
    const tip = page.locator('.neo-tooltip');
    await page.locator('#' + SHARED).hover();
    await expect(tip).toHaveAttribute('data-neo-align-anchor', 'bottom');
    await page.locator('#tooltip-departure-shared-2').hover();
    await expect(tip).toHaveText('Copy item');
    await expect(tip).not.toHaveAttribute('data-neo-align-anchor', /.+/);
    expect(await tip.evaluate(node => getComputedStyle(node, '::after').content)).toBe('none')
});

test('scrolling a focused target aims at its visible slice, then retires the fully clipped arrow', async ({page}) => {
    const tip = page.locator('.neo-tooltip'), target = page.locator('#' + SHARED);
    await target.evaluate(node => {
        Object.assign(node.parentElement.style, {width: '160px', overflow: 'auto', position: 'relative'});
        for (const child of node.parentElement.children) child.style.flexShrink = '0'
    });
    await target.focus();
    await expect(tip).toHaveAttribute('data-neo-align-anchor', 'bottom');

    const visibleCenter = await target.evaluate(node => {
        const row = node.parentElement;
        row.scrollLeft = Math.floor(node.offsetWidth / 2);
        const bounds = node.getBoundingClientRect();
        return (row.getBoundingClientRect().left + bounds.right) / 2
    });
    await expect.poll(() => tip.evaluate(node => node.getBoundingClientRect().x + node.clientLeft +
        parseFloat(node.style.getPropertyValue('--neo-align-anchor-offset')))).toBeCloseTo(visibleCenter, 0);

    await target.evaluate(node => {node.parentElement.scrollLeft = node.offsetWidth + 4});
    await expect(page.locator('.neo-tooltip[data-neo-align-anchor]')).toHaveCount(0)
});

test('a shared tooltip tracks a resize of its new target after retargeting', async ({page}) => {
    const tip = page.locator('.neo-tooltip'), next = page.locator('#tooltip-departure-shared-3');
    await next.evaluate(node => {node.parentElement.style.width = '700px'});
    await page.locator('#' + SHARED).hover();
    await expect(tip).toHaveAttribute('data-neo-align-anchor', 'bottom');
    await next.hover();
    await expect(tip).toHaveText('Delete item');
    // Let observation of the changed tooltip text settle before resizing only its new target.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const expected = await next.evaluate(node => {
        node.style.width = '190px';
        const bounds = node.getBoundingClientRect();
        return bounds.left + bounds.width / 2
    });
    await expect.poll(() => tip.evaluate(node => node.getBoundingClientRect().x + node.clientLeft +
        parseFloat(node.style.getPropertyValue('--neo-align-anchor-offset')))).toBeCloseTo(expected, 0)
});

test('a tooltip sits at its target when the document scrolls', async ({page}) => {
    const tip = page.locator('.neo-tooltip'), target = page.locator('#' + SHARED);

    // An app embedded in a scrolling page: no pinned html tag (`applyFixedPositionToHtmlTag: false`)
    const scrolled = await page.evaluate(() => {
        Object.assign(document.documentElement.style, {display: 'block', height: 'auto', overflow: 'visible', position: 'static'});
        Object.assign(document.body.style, {height: '3000px', overflow: 'visible', paddingTop: '1000px'});
        scrollTo(0, 1000);
        return scrollY
    });
    expect(scrolled, 'control: the document scrolls').toBe(1000);

    await target.hover();
    await expect(tip).toHaveAttribute('data-neo-align-anchor', 'bottom');

    const from = await target.boundingBox(), to = await tip.boundingBox();

    expect(Math.abs(to.y - from.y - from.height), 'the gap below the target').toBeLessThan(20);
    expect(Math.abs(to.x + to.width / 2 - from.x - from.width / 2), 'centered on it').toBeLessThan(2)
});
