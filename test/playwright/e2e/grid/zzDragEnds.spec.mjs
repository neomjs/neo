import {expect, test} from '../../fixtures.mjs';

/**
 * Every header of every region against the first body row: how far its cell is off, in left edge and width, and whether it shows.
 */
const measure = page => page.evaluate(() => {
    const outside = node => !node.closest('.neo-dragproxy'),
          rows    = [...document.querySelectorAll('.neo-grid-body')].filter(outside).map(body => body.querySelector('.neo-grid-row')),
          buttons = [...document.querySelectorAll('.neo-grid-header-toolbar .neo-grid-header-button')].filter(outside),
          result  = {left: 0, width: 0, missing: [], hidden: [], order: '', proxies: document.querySelectorAll('.neo-dragproxy').length};

    buttons.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    result.order = buttons.map(button => button.textContent.trim().slice(0, 4)).join(' ');

    buttons.forEach(button => {
        const box  = button.getBoundingClientRect(),
              cell = rows.map(row => row?.querySelector(`[aria-colindex="${button.getAttribute('aria-colindex')}"]`)).find(Boolean),
              text = button.textContent.trim().slice(0, 4),
              clip = button.closest('.neo-grid-header-toolbar').getBoundingClientRect();

        if (box.right <= clip.left || box.left >= clip.right || getComputedStyle(button).visibility === 'hidden') return;
        if (!cell) return result.missing.push(text);

        const at = cell.getBoundingClientRect();
        getComputedStyle(cell).visibility !== 'visible' && result.hidden.push(text);
        result.left  = Math.max(result.left,  Math.round(Math.abs(at.left  - box.left)));
        result.width = Math.max(result.width, Math.round(Math.abs(at.width - box.width)))
    });

    return result
});

const center = async (page, selector, text) => {
    const box = await page.locator(selector, {hasText: text}).first().boundingBox();
    return {box, x: box.x + box.width / 2, y: box.y + box.height / 2}
};

const GROUP = '.neo-grid-header-group-row .neo-grid-header-group-cell',
      LEAF  = '.neo-grid-header-toolbar .neo-grid-header-button';

const press = async (page, from, toX) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + Math.sign(toX - from.x) * 20, from.y, {steps: 4});
    await page.mouse.move(toX, from.y, {steps: 16})
};

const watch = page => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message.slice(0, 140)));
    page.on('console', message => message.type() === 'error' && errors.push(message.text().slice(0, 140)));
    return errors
};

for (const kind of ['group', 'leaf']) {
    for (const end of ['moved', 'back', 'escape']) {
        test(`${kind} drag, resized while held, ends: ${end}`, async ({page}) => {
            const errors = watch(page);

            await page.setViewportSize({width: 2600, height: 800});
            await page.goto('/examples/grid/headerGroups/index.html');
            await expect(page.locator(GROUP)).toHaveCount(5);
            await page.waitForTimeout(1200);

            const start  = await measure(page),
                  from   = kind === 'group' ? await center(page, GROUP, 'Q3') : await center(page, LEAF, 'Feb'),
                  target = kind === 'group' ? await center(page, GROUP, 'Q2') : await center(page, LEAF, 'Jan'),
                  toX    = target.box.x + 10 + from.box.width / 2;

            await press(page, from, toX);
            await page.waitForTimeout(400);
            await page.setViewportSize({width: 2300, height: 800});
            await page.waitForTimeout(700);

            const held = await measure(page);

            if (end === 'back') await page.mouse.move(from.x, from.y, {steps: 16});
            await page.waitForTimeout(300);
            if (end === 'escape') await page.keyboard.press('Escape');
            await page.mouse.up();
            await page.waitForTimeout(1200);

            const after = await measure(page);

            console.log(`WALK ${kind} ${end} | start ${start.left}/${start.width} | held ${held.left}/${held.width} hidden[${held.hidden}] | after ${after.left}/${after.width} missing[${after.missing}] hidden[${after.hidden}] proxies ${after.proxies} | ${after.order} | errors ${errors.length} ${errors[0] ?? ''}`);
            expect(after.left).toBeLessThan(3);
            expect(after.width).toBeLessThan(3)
        })
    }

    test(`${kind} drag right after a resize`, async ({page}) => {
        const errors = watch(page);

        await page.setViewportSize({width: 2600, height: 800});
        await page.goto('/examples/grid/headerGroups/index.html');
        await expect(page.locator(GROUP)).toHaveCount(5);
        await page.waitForTimeout(1200);

        const from   = kind === 'group' ? await center(page, GROUP, 'Q3') : await center(page, LEAF, 'Feb'),
              target = kind === 'group' ? await center(page, GROUP, 'Q2') : await center(page, LEAF, 'Jan'),
              toX    = target.box.x + 10 + from.box.width / 2;

        await page.setViewportSize({width: 2300, height: 800});
        await press(page, from, toX);
        await page.waitForTimeout(900);

        const held = await measure(page);

        await page.mouse.up();
        await page.waitForTimeout(1200);

        const after = await measure(page);

        console.log(`WALK ${kind} early | held ${held.left}/${held.width} hidden[${held.hidden}] | after ${after.left}/${after.width} missing[${after.missing}] hidden[${after.hidden}] | ${after.order} | errors ${errors.length} ${errors[0] ?? ''}`);
        expect(after.left).toBeLessThan(3)
    })
}

test('the lock policy crosses its breakpoint while a column is held', async ({page}) => {
    const errors = watch(page);

    await page.setViewportSize({width: 1280, height: 800});
    await page.goto('/examples/grid/orderReviewDesk/index.html');
    await expect(page.locator(GROUP)).toHaveCount(3);
    await page.waitForTimeout(1200);

    const start = await measure(page),
          from  = await center(page, LEAF, 'Region'),
          toX   = from.x - 90;

    await press(page, from, toX);
    await page.waitForTimeout(400);
    await page.setViewportSize({width: 720, height: 800});
    await page.waitForTimeout(900);

    const held = await measure(page);

    await page.mouse.up();
    await page.waitForTimeout(1500);

    const after = await measure(page);

    console.log(`WALK policy | start ${start.left}/${start.width} ${start.order} | held ${held.left}/${held.width} missing[${held.missing}] hidden[${held.hidden}] | after ${after.left}/${after.width} missing[${after.missing}] hidden[${after.hidden}] | ${after.order} | errors ${errors.length} ${errors.join(' || ')}`)
});
