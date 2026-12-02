import {expect, test} from '@playwright/test';

const chalk = 'neo-theme-emmy-light',
      night = 'neo-theme-neo-dark';

/**
 * Compare the same mounted widget with a standalone reference for the inner theme, then reverse both
 * themes in place. A meaningful difference between the two standalone readings keeps the check sensitive.
 */
async function checkNestedThemes(page, widget, readPaint) {
    const worker   = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs')),
          id       = await widget.getAttribute('id'),
          viewport = page.locator('.neo-viewport').first(),
          rootId   = await viewport.getAttribute('id');

    async function apply(outer, inner) {
        await worker.evaluate(([rootId, id, outer, inner]) => {
            Neo.get(rootId).theme = outer;
            Neo.get(id).theme     = inner
        }, [rootId, id, outer, inner]);

        await expect(viewport).toHaveClass(new RegExp(outer));
        if (inner) {
            await expect(widget).toHaveClass(new RegExp(inner))
        } else {
            await expect(widget).not.toHaveClass(/\bneo-theme-(?:neo|emmy)-/)
        }
    }

    await apply(chalk, null);
    const lightPaint = await readPaint();
    await apply(night, null);
    const darkPaint = await readPaint();

    expect(lightPaint).not.toEqual(darkPaint);
    await apply(chalk, night);
    await expect.poll(readPaint).toEqual(darkPaint);
    await apply(night, chalk);
    await expect.poll(readPaint).toEqual(lightPaint);

    return {lightPaint, darkPaint}
}

test('selected day and keyboard destination keep the local date skin', async ({page}) => {
    await page.goto('/examples/component/dateSelector/index.html?theme=' + chalk);

    const picker = page.locator('.neo-dateselector:visible').first(),
          day    = picker.locator('.neo-cell.neo-selected');

    await expect(day).toBeVisible();
    const worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));
    await worker.evaluate(id => {Neo.get(id).selectionModel.selectOnNavigate = false}, await picker.getAttribute('id'));
    await day.focus();
    await page.keyboard.press('ArrowRight');

    const marker = picker.locator('.neo-navigated .neo-cell-content');
    await expect(marker).toBeVisible();

    const {lightPaint, darkPaint} = await checkNestedThemes(page, picker, async () => ({
        fill   : await day.locator('.neo-cell-content').evaluate(node => getComputedStyle(node).backgroundColor),
        outline: await marker.evaluate(node => getComputedStyle(node).outlineColor),
        radius : await marker.evaluate(node => getComputedStyle(node).borderRadius)
    }));

    expect(lightPaint.radius).toBe('2px 8px');
    expect(darkPaint.radius).toBe('50%');
    expect(lightPaint.outline).not.toBe(darkPaint.outline)
});

test('Circle keeps the local face and marks only the selected portrait', async ({page}) => {
    await page.goto('/examples/component/circle/index.html?theme=' + chalk);

    const circle = page.locator('.neo-circle-component'),
          face   = circle.locator('.neo-circle');

    await expect(face).toBeVisible();
    const {lightPaint, darkPaint} = await checkNestedThemes(page, circle, () => face.evaluate(node => {
        const {backgroundImage, colorScheme, fontFamily} = getComputedStyle(node);
        return {backgroundImage, colorScheme, fontFamily}
    }));

    expect(lightPaint.colorScheme).toBe('light');
    expect(lightPaint.fontFamily).toContain('Source Code Pro');
    expect(darkPaint.colorScheme).toBe('dark');
    expect(darkPaint.fontFamily).toContain('Lato');

    const worker    = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs')),
          selection = circle.locator('.neo-circle-item.neo-selected');

    await page.getByText('Expand', {exact: true}).click();
    const portraits = circle.locator('.neo-circle-item');
    await expect(portraits.nth(1)).toBeAttached();
    const id = await circle.getAttribute('id');
    await worker.evaluate(id => {
        const view = Neo.get(id);
        view.selectionModel = {};
        view.selectionModel.select(view.getItemId(0))
    }, id);
    await expect(selection).toHaveCount(1);
    await expect(selection).toHaveAttribute('aria-selected', 'true');
    await expect(portraits.nth(0)).toHaveClass(/neo-selected/);
    await worker.evaluate(id => {
        const view = Neo.get(id);
        view.selectionModel.select(view.getItemId(1))
    }, id);
    await expect(selection).toHaveCount(1);
    await expect(portraits.nth(1)).toHaveClass(/neo-selected/);
    await expect(selection).not.toHaveCSS('box-shadow', 'none')
});
