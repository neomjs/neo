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

for (const theme of [chalk, 'neo-theme-emmy-dark']) {
    test(`today remains legible at phone width in ${theme}`, async ({page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await page.goto('/examples/component/dateSelector/index.html?theme=' + theme);
        const picker = page.locator('.neo-dateselector:visible').first(),
              today  = picker.locator('[aria-current="date"]'),
              face   = today.locator('.neo-cell-content');

        await expect(today).toHaveAttribute('aria-selected', 'true');
        const centers = await picker.locator('.neo-center-region').evaluate(region => {
            const center = box => box.top + box.height / 2;
            return [...region.children].map(node => {
                const range = document.createRange();
                range.selectNodeContents(node);
                return center(range.getBoundingClientRect()) - center(region.getBoundingClientRect())
            })
        });
        expect(centers).toHaveLength(2);
        for (const center of centers) expect(Math.abs(center)).toBeLessThan(.25);
        const worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));
        await worker.evaluate(id => {Neo.get(id).selectionModel.selectOnNavigate = false}, await picker.getAttribute('id'));
        const back = (await today.textContent()).trim() === '1' ? 'ArrowRight' : 'ArrowLeft',
              next = back === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft';
        await today.focus();
        await page.keyboard.press(back);
        await page.keyboard.press(next);
        await expect(today).toHaveClass(/neo-navigated/);
        await expect(face).toHaveCSS('text-decoration-line', 'underline');
        await expect(face).toHaveCSS('outline-style', 'solid');
        await expect(face).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await page.keyboard.press(back);
        await expect(today).not.toHaveClass(/neo-navigated/);
        await expect(today).toHaveAttribute('aria-selected', 'true');
        await expect(face).toHaveCSS('text-decoration-line', 'underline');
    })
}

test('calendar month marks the local date and follows its nearest theme', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto('/test/playwright/component/apps/calendar-month/index.html');
    const month = page.locator('#calendar-month-view'),
          today = month.locator('[aria-current="date"]');
    await expect(month).toBeAttached();
    const worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));
    const dateId = await worker.evaluate(() => {
        const date = new Date();
        Neo.get('calendar-month-view').setState('currentDate', date);
        return [date.getFullYear(), String(date.getMonth()+1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
    });
    await expect(today).toHaveCount(1);
    await expect(today).toHaveAttribute('id', 'calendar-month-view__day_number__' + dateId);
    for (const scheme of [chalk, 'neo-theme-emmy-dark', night]) {
        await worker.evaluate(theme => {Neo.get('calendar-month-view').theme = theme}, scheme);
        await expect(today).toHaveCSS('text-decoration-line', scheme === night ? 'none' : 'underline');
        await expect(month.locator('.neo-day-number:not([aria-current])').first()).toHaveCSS('text-decoration-line', 'none')
    }
});

test('calendar example keeps Amber Thread when switching schemes', async ({page}) => {
    await page.goto('/examples/calendar/basic/index.html?theme=' + chalk);
    const root = page.locator('.neo-viewport').first();
    await expect(root).toHaveClass(/neo-theme-emmy-light/);
    await page.getByRole('button', {name: 'Theme Dark'}).click();
    await expect(root).toHaveClass(/neo-theme-emmy-dark/);
    await page.getByRole('button', {name: 'Theme Light'}).click();
    await expect(root).toHaveClass(/neo-theme-emmy-light/)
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
