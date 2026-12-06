import {expect, test} from '@playwright/test';

const route = '/examples/theme/middleWatch/index.html';

/** @summary The grid row of one thread. */
const row = (page, title) => page.locator('.mw-threads .neo-grid-row', {hasText: title});

/** @summary A form field of the record pane by the record field it edits. */
const field = (page, name) => page.locator(`.mw-record :is(input, textarea)[name="${name}"]`);

/**
 * @summary Paints each selector's computed colour on a canvas and reports whether blue is its strongest channel.
 * A canvas reads any CSS colour the same way, whether the theme wrote it as `oklch()` or as a hex value.
 */
async function isBlue(page, targets) {
    return page.evaluate(list => {
        const context = Object.assign(document.createElement('canvas'), {height: 1, width: 1}).getContext('2d');

        return Object.fromEntries(list.map(([name, selector, property, pseudo]) => {
            const node = document.querySelector(selector);

            context.clearRect(0, 0, 1, 1);
            context.fillStyle = getComputedStyle(node, pseudo || null)[property];
            context.fillRect(0, 0, 1, 1);

            const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;

            return [name, blue > red + 16 && blue > green + 16]
        }))
    }, targets)
}

/** @summary What the theme paints with its thread, and the one place it paints with its mark. */
async function expectOnlyTheFocusRingBlue(page) {
    const focused = ['focused field', '.mw-record input[name="heldBy"]', 'borderTopColor'];

    await field(page, 'heldBy').focus();
    // The field's focus state arrives from the app worker, and its edge eases into the colour
    await expect.poll(async () => (await isBlue(page, [focused]))['focused field']).toBe(true);

    expect(await isBlue(page, [
        focused,
        ['lit pane jamb',  '.mw-pane.mw-lit',                                       'borderLeftColor'],
        ['selected row',   '.mw-threads .neo-grid-row.neo-selected .neo-grid-cell', 'backgroundColor'],
        ['selected bar',   '.mw-watch .neo-timeline-bar-highlighted',               'backgroundColor', '::before'],
        ['mark',           '.mw-mark',                                              'backgroundColor'],
        ['primary action', '.mw-handover',                                          'backgroundColor'],
        ['hint',           '.mw-hint',                                              'color'],
        ['heading',        '.mw-record-title',                                      'color']
    ])).toEqual({
        'focused field' : true,
        'lit pane jamb' : false,
        'selected row'  : false,
        'selected bar'  : false,
        'mark'          : false,
        'primary action': false,
        'hint'          : false,
        'heading'       : false
    })
}

/**
 * @summary The alpha of a computed colour: `rgb(...)`, `rgba(..., a)`, `oklch(... / a)` or `color(srgb ... / a)`.
 * A colour with no `/ a` and no fourth `rgba` number is opaque.
 */
function alphaOf(colour) {
    const alpha = colour.match(/\/\s*([\d.]+)(%?)\s*\)$/) || colour.match(/^rgba\((?:[^,]+,){3}\s*([\d.]+)(%?)\s*\)$/);

    return alpha ? parseFloat(alpha[1]) / (alpha[2] ? 100 : 1) : 1
}

/**
 * @summary How many layers of a computed `box-shadow` show: the commas outside parentheses split it, and a layer
 * shows when its colour has an alpha above 0.
 */
function visibleShadowLayers(boxShadow) {
    const layers = [];
    let   depth  = 0,
          start  = 0;

    for (let index = 0; index < boxShadow.length; index++) {
        const char = boxShadow[index];

        depth += char === '(' ? 1 : char === ')' ? -1 : 0;

        if (char === ',' && depth === 0) {
            layers.push(boxShadow.slice(start, index));
            start = index + 1
        }
    }

    layers.push(boxShadow.slice(start));

    return layers.map(layer => layer.match(/[a-z]+\([^)]*\)/)?.[0]).filter(colour => colour && alphaOf(colour) > 0).length
}

/** @summary What a node paints behind its content, as computed: its background layers and its shadows. */
const paint = node => {
    const {backgroundImage, boxShadow} = getComputedStyle(node);

    return {backgroundImage, boxShadow}
};

test('the desk opens at night, and in the theme its address names', async ({page}) => {
    await page.goto(route);

    const desk = page.locator('.middle-watch');

    await expect(desk).toHaveClass(/neo-theme-mnemosyne-dark/);
    await expect(page.locator('.mw-title')).toHaveText('Middle Watch');
    await expect(page.locator('.mw-clock')).toHaveText('03:12');

    // The four hours, the now line in each lane, and an area with nothing open
    await expect(page.locator('.mw-watch .neo-timeline-tick-label')).toContainText(['00:00', '01:00', '02:00', '03:00']);
    await expect(page.locator('.mw-watch .neo-timeline-cell .neo-timeline-now')).toHaveCount(4);
    await expect(page.locator('.mw-threads .mw-area .mw-quiet')).toHaveText('Nothing open. The channel is quiet.');

    await page.goto(route + '?theme=neo-theme-neo-light');

    // A light launch is the relief's page of the same record
    await expect(desk).toHaveClass(/neo-theme-neo-light/);
    await expect(page.locator('.mw-title')).toHaveText('Middle Watch');
    await expect(page.locator('.mw-where')).toContainText('handover to the morning watch');
    await expect(page.locator('.mw-threads .neo-is-modified')).toHaveCount(0)
});

test('an edit stays open until its thread is tied', async ({page}) => {
    await page.goto(route);

    const fog  = row(page, 'Fog bank ahead'),
          next = fog.locator('[data-field="nextCheck"]'),
          hint = page.locator('.mw-hint');

    // The watch opens at 03:12 with one value changed and not kept yet
    await expect(page.locator('.mw-threads .neo-is-modified')).toHaveCount(1);
    await expect(hint).toHaveText('Not kept yet: next check, was 04:10');

    // A grid cell
    await next.dblclick();
    await page.locator('.neo-grid-editor input').fill('03:40');
    await page.keyboard.press('Enter');
    await expect(next).toHaveText('03:40');
    await expect(next).toHaveClass(/neo-is-modified/);

    // The record pane shows the same thread, and its field is dirty with it
    await expect(page.locator('.mw-record-title')).toHaveText('Fog bank ahead');
    await expect(field(page, 'nextCheck')).toHaveValue('03:40');
    await expect(page.locator('.mw-record .neo-is-dirty')).toHaveCount(1);
    await expect(hint).toHaveText('Not kept yet: next check, was 03:30');

    // A form field
    await field(page, 'planned').fill('Fog signal at 1.5 nm');
    await expect(page.locator('.mw-record .neo-is-dirty')).toHaveCount(2);
    await expect(hint).toHaveText('Not kept yet: next check, planned');

    await page.getByRole('button', {name: 'Tie this thread'}).click();

    await expect(fog).toHaveClass(/mw-tied/);
    await expect(fog.locator('.neo-is-modified')).toHaveCount(0);
    await expect(page.locator('.mw-record .neo-is-dirty')).toHaveCount(0);
    await expect(hint).toHaveText('Tied at 03:12. Everything here is kept.');
    await expect(page.locator('.mw-kept .neo-list-item')).toHaveCount(6);
    await expect(page.locator('.mw-kept .neo-list-item').first()).toHaveText('03:12Fog bank ahead');
    await expect(page.locator('.mw-pane .mw-count').first()).toHaveText('5 open · 2 carried over · 6 tied');

    // The edit of the other thread is still open
    await expect(page.locator('.mw-threads .neo-is-modified')).toHaveCount(1)
});

test('choosing Tied in the record ties the thread at the time on the clock', async ({page}) => {
    await page.goto(route);

    await page.locator('.mw-record .neo-combobox .neo-field-trigger').click();
    await page.getByRole('option', {name: 'Tied'}).click();

    await expect(page.locator('.mw-record-kicker')).toHaveText('Engine room · tied at 03:12');
    await expect(row(page, 'Port generator: oil pressure')).toHaveClass(/mw-tied/);
    await expect(page.locator('.mw-kept .neo-list-item').first()).toHaveText('03:12Port generator: oil pressure');
    await expect(page.locator('.mw-threads .neo-is-modified')).toHaveCount(0);
    await expect(page.getByRole('button', {name: 'Tie this thread'})).toBeDisabled()
});

test('handing over keeps what is open and turns the night into day', async ({page}) => {
    await page.goto(route);

    const desk = page.locator('.middle-watch'),
          kept = page.locator('.mw-kept .neo-list-item');

    await expect(desk).toHaveClass(/neo-theme-mnemosyne-dark/);
    await field(page, 'heldBy').fill('Third engineer');
    await expect(page.locator('.mw-record .neo-is-dirty')).toHaveCount(2);

    const keptTonight = await kept.allTextContents();

    // At 03:12 no check is due
    await expect(page.locator('.mw-threads .mw-due')).toHaveCount(0);

    await page.getByRole('button', {name: 'Hand over the watch'}).click();

    await expect(desk).toHaveClass(/neo-theme-mnemosyne-light/);
    await expect(page.locator('.mw-title')).toHaveText('Middle Watch');
    await expect(page.locator('.mw-where')).toContainText('handover to the morning watch');
    await expect(page.locator('.mw-clock')).toHaveText('04:00');

    // At 04:00 a check planned for 03:30 is due and leans, and one planned for 05:45 is not
    await expect(row(page, 'Fog bank ahead')).toHaveClass(/mw-due/);
    await expect(row(page, 'Fog bank ahead').locator('[data-field="nextCheck"]')).toHaveCSS('font-style', 'italic');
    await expect(row(page, 'Pilot ladder, starboard')).not.toHaveClass(/mw-due/);
    await expect(row(page, 'Pilot ladder, starboard').locator('[data-field="nextCheck"]')).toHaveCSS('font-style', 'normal');
    await expect(page.locator('.mw-threads .neo-is-modified')).toHaveCount(0);
    await expect(page.locator('.mw-record .neo-is-dirty')).toHaveCount(0);

    // The same records: the selected thread, its values and what was kept
    await expect(row(page, 'Port generator: oil pressure')).toHaveClass(/neo-selected/);
    await expect(page.locator('.mw-record-title')).toHaveText('Port generator: oil pressure');
    await expect(field(page, 'heldBy')).toHaveValue('Third engineer');
    await expect(field(page, 'nextCheck')).toHaveValue('03:30');
    await expect(kept).toHaveText(keptTonight);

    // The watch is over: no hour is still to stand
    await expect(page.locator('.mw-watch .neo-timeline-now')).toHaveCount(0);
    await expectOnlyTheFocusRingBlue(page);

    await page.getByRole('button', {name: 'Accept the handover'}).click();

    await expect(desk).toHaveClass(/neo-theme-mnemosyne-dark/);
    await expect(page.locator('.mw-clock')).toHaveText('03:12');
    await expect(page.locator('.mw-threads .mw-due')).toHaveCount(0);
    await expect(field(page, 'heldBy')).toHaveValue('Third engineer')
});

test('under a theme with one scheme the watch still changes hands, both ways', async ({page}) => {
    await page.goto(route + '?theme=neo-theme-cyberpunk');

    const desk  = page.locator('.middle-watch'),
          clock = page.locator('.mw-clock'),
          where = page.locator('.mw-where');

    await expect(desk).toHaveClass(/neo-theme-cyberpunk/);
    await expect(clock).toHaveText('03:12');
    await field(page, 'heldBy').fill('Third engineer');
    await expect(page.locator('.mw-record .neo-is-dirty')).toHaveCount(2);

    await page.getByRole('button', {name: 'Hand over the watch'}).click();

    // The relief reads the same record at 04:00, in the only look this theme has
    await expect(where).toContainText('handover to the morning watch');
    await expect(clock).toHaveText('04:00');
    await expect(desk).toHaveClass(/neo-theme-cyberpunk/);
    await expect(page.locator('.mw-threads .neo-is-modified')).toHaveCount(0);
    await expect(page.locator('.mw-record .neo-is-dirty')).toHaveCount(0);
    await expect(row(page, 'Port generator: oil pressure')).toHaveClass(/neo-selected/);
    await expect(field(page, 'heldBy')).toHaveValue('Third engineer');

    await page.getByRole('button', {name: 'Accept the handover'}).click();

    await expect(where).not.toContainText('morning watch');
    await expect(clock).toHaveText('03:12');
    await expect(desk).toHaveClass(/neo-theme-cyberpunk/);
    await expect(row(page, 'Port generator: oil pressure')).toHaveClass(/neo-selected/);
    await expect(field(page, 'heldBy')).toHaveValue('Third engineer')
});

test('the pane you are in is the only lit one, and only the focus ring is blue', async ({page}) => {
    await page.goto(route);

    const lit = page.locator('.mw-pane.mw-lit');

    await expect(lit).toHaveCount(1);
    await expect(lit).toHaveClass(/mw-record/);

    // By pointer
    await row(page, 'Fuel transfer to the day tank').click();
    await expect(lit).toHaveCount(1);
    await expect(lit.locator('.mw-threads')).toHaveCount(1);
    await expect(page.locator('.mw-record-title')).toHaveText('Fuel transfer to the day tank');

    // By keyboard: focus enters the watch, and Enter on a bar selects its thread
    await page.locator('.mw-watch .neo-timeline-bar[data-event-id="deck-2"]').focus();
    await expect(lit).toHaveCount(1);
    await expect(lit.locator('.mw-watch')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(page.locator('.mw-record-title')).toHaveText('Reefer 14: supply air');
    await expect(row(page, 'Reefer 14: supply air')).toHaveClass(/neo-selected/);

    await expectOnlyTheFocusRingBlue(page);
    await expect(lit).toHaveCount(1);
    await expect(lit).toHaveClass(/mw-record/)
});

test('by keyboard, arrows move the selected thread and Enter edits its next check', async ({page}) => {
    await page.goto(route);

    const purifier = row(page, 'Purifier 2 back in service'),
          editor   = page.locator('.neo-grid-editor input');

    await row(page, 'Fuel transfer to the day tank').locator('[data-field="label"]').click();
    await expect(page.locator('.mw-record-title')).toHaveText('Fuel transfer to the day tank');

    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.mw-record-title')).toHaveText('Purifier 2 back in service');

    for (const column of ['state', 'since', 'nextCheck']) {
        await page.keyboard.press('ArrowRight');
        await expect(purifier.locator(`[data-field="${column}"]`)).toHaveClass(/neo-selected/)
    }

    await page.keyboard.press('Enter');
    await expect(editor).toHaveValue('03:45');
    await editor.fill('03:50');
    await page.keyboard.press('Enter');

    await expect(purifier.locator('[data-field="nextCheck"]')).toHaveClass(/neo-is-modified/);
    await expect(field(page, 'nextCheck')).toHaveValue('03:50')
});

test('at the cover camera\'s width the clock and the action keep the header\'s first row, by night and by day', async ({page}) => {
    await page.setViewportSize({width: 960, height: 540});
    await page.goto(route);

    const title   = page.locator('.mw-title'),
          sameRow = async selector => {
              const [a, b] = await Promise.all([title.boundingBox(), page.locator(selector).boundingBox()]);

              return Math.abs(a.y + a.height / 2 - b.y - b.height / 2) < a.height
          };

    for (const [clock, action] of [['03:12', 'Hand over the watch'], ['04:00', 'Accept the handover']]) {
        await expect(page.locator('.mw-clock')).toHaveText(clock);
        await expect(title).toHaveText('Middle Watch');
        await expect.poll(() => sameRow('.mw-clock'), `${clock}: the clock`).toBe(true);
        await expect.poll(() => sameRow('.mw-handover'), `${clock}: the action`).toBe(true);

        await page.getByRole('button', {name: action}).click()
    }
});

test('at the cover camera\'s width the record reads whole and its three rows share their edges, in both stock schemes', async ({page}) => {
    await page.setViewportSize({width: 960, height: 540});

    for (const theme of ['neo-theme-neo-dark', 'neo-theme-neo-light']) {
        await page.goto(`${route}?theme=${theme}`);
        await expect(page.locator('.middle-watch')).toHaveClass(new RegExp(theme));
        await expect(field(page, 'planned')).toHaveValue('Filter change, 08:00');

        // No field cuts its value, and the note for the relief shows its last line
        for (const name of ['heldBy', 'limit', 'nextCheck', 'planned', 'reading', 'state']) {
            await expect.poll(() => field(page, name).evaluate(node => node.scrollWidth <= node.clientWidth),
                `${theme}: ${name} shows its value`).toBe(true)
        }

        await expect.poll(() => field(page, 'note').evaluate(node => node.scrollHeight <= node.clientHeight),
            `${theme}: the note shows its last line`).toBe(true);

        // The note ends where the form's second column ends, and the readings sit under its third
        await expect(page.locator('.mw-two .mw-trend')).toBeVisible();

        const edges = await page.evaluate(() => {
            const box    = node => node.getBoundingClientRect(),
                  fields = [...document.querySelectorAll('.mw-form > .neo-textfield')].map(box),
                  note   = box(document.querySelector('.mw-two .mw-note')),
                  trend  = box(document.querySelector('.mw-two .mw-trend'));

            return [
                ['left',  fields[0].left,  fields[3].left,  note.left],
                ['split', fields[1].right, fields[4].right, note.right],
                ['third', fields[2].left,  fields[5].left,  trend.left],
                ['right', fields[2].right, fields[5].right, trend.right]
            ]
        });

        for (const [name, ...values] of edges) {
            expect(Math.max(...values) - Math.min(...values), `${theme}: the ${name} edge`).toBeLessThanOrEqual(1)
        }

        // A time column's header ends where its times end. A spaced header's last letter carries its spacing too
        const textRight = node => {
            const range = document.createRange();

            range.selectNodeContents(node);
            return range.getBoundingClientRect().right - (parseFloat(getComputedStyle(node).letterSpacing) || 0)
        };

        for (const [index, name] of [[2, 'since'], [3, 'nextCheck']]) {
            const header = await page.locator('.mw-threads .neo-grid-header-button .neo-button-text').nth(index).evaluate(textRight),
                  cell   = await row(page, 'Crossing traffic').locator(`[data-field="${name}"]`).evaluate(textRight);

            expect(Math.abs(header - cell), `${theme}: the ${name} header over its times`).toBeLessThanOrEqual(1.5)
        }
    }
});

test('at phone width the desk stacks and a thread is still edited and tied', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(route);

    await expect(page.locator('.mw-record-title')).toHaveText('Port generator: oil pressure');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    expect(await page.locator('.mw-threads').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);

    // The panes keep their own height and the desk scrolls: no pane is squeezed into the screen
    expect(await page.locator('.middle-watch').evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
    expect(await page.locator('.mw-record').evaluate(node => node.scrollHeight <= node.clientHeight + 1)).toBe(true);
    await page.locator('.mw-kept-foot').scrollIntoViewIfNeeded();
    await expect(page.locator('.mw-kept-foot')).toBeInViewport();

    await field(page, 'reading').fill('2.6');
    await expect(page.locator('.mw-hint')).toHaveText('Not kept yet: next check, reading');
    await expect(page.locator('.mw-log .neo-list-item').nth(1)).toContainText('03:12Reading, under the limit');

    await page.getByRole('button', {name: 'Tie this thread'}).click();
    await expect(row(page, 'Port generator: oil pressure')).toHaveClass(/mw-tied/);
    await expect(page.locator('.mw-threads .neo-is-modified')).toHaveCount(0)
});

test('at night the pane you are in is lit', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(route + '?theme=neo-theme-mnemosyne-dark');

    const lit  = page.locator('.mw-pane.mw-lit'),
          rest = page.locator('.mw-pane:not(.mw-lit)').first();

    await expect(page.locator('.middle-watch')).toHaveClass(/neo-theme-mnemosyne-dark/);
    await expect(lit).toBeVisible();
    await expect(rest).toBeVisible();

    await expect.poll(async () => {
        const {backgroundImage, boxShadow} = await lit.evaluate(paint);

        return [backgroundImage.includes('linear-gradient'), backgroundImage.includes('radial-gradient'), visibleShadowLayers(boxShadow) >= 2]
    }, 'the lit pane: a linear and a radial gradient, two visible shadows').toEqual([true, true, true]);

    await expect.poll(async () => (await rest.evaluate(paint)).backgroundImage, 'a pane at rest').toBe('none')
});

test('by day the sheet you read lifts', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(route + '?theme=neo-theme-mnemosyne-light');

    const lit  = page.locator('.mw-pane.mw-lit'),
          rest = page.locator('.mw-pane:not(.mw-lit)').first();

    await expect(page.locator('.middle-watch')).toHaveClass(/neo-theme-mnemosyne-light/);
    await expect(lit).toBeVisible();
    await expect(rest).toBeVisible();

    await expect.poll(async () => {
        const {backgroundImage, boxShadow} = await lit.evaluate(paint);

        return [visibleShadowLayers(boxShadow) >= 2, backgroundImage.includes('linear-gradient')]
    }, 'the lit sheet: two visible shadows and a linear gradient').toEqual([true, true]);

    await expect.poll(async () => visibleShadowLayers((await rest.evaluate(paint)).boxShadow), 'a sheet at rest: its visible shadows').toBeGreaterThanOrEqual(1)
});

test('the watch shows its four lanes whole and fills its pane', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(route + '?theme=neo-theme-mnemosyne-dark');

    const watch = page.locator('.mw-watch');

    await expect(watch).toBeVisible();
    await expect(watch.locator('.neo-timeline-tick-label')).toContainText(['00:00', '01:00', '02:00', '03:00']);
    await expect(watch.locator('.neo-grid-row').last()).toBeVisible();

    await expect.poll(() => watch.evaluate(node => [...node.querySelectorAll('.neo-grid-horizontal-scrollbar, .neo-grid-vertical-scrollbar')]
        .map(strip => strip.offsetWidth * strip.offsetHeight).filter(Boolean)), 'the scrollbar strips that take room').toEqual([]);

    await expect.poll(() => watch.evaluate(node => {
        const rows = node.querySelectorAll('.neo-grid-row');

        return rows[rows.length - 1].getBoundingClientRect().bottom - node.getBoundingClientRect().bottom
    }), 'the last lane against the floor of the watch').toBeLessThanOrEqual(1);

    await expect.poll(() => watch.evaluate(node => {
        const {borderRightWidth, paddingRight} = getComputedStyle(node);

        return Math.abs(node.getBoundingClientRect().right - parseFloat(borderRightWidth) - parseFloat(paddingRight)
            - node.querySelector('.neo-timeline-header').getBoundingClientRect().right)
    }), 'the time axis against the right edge of the watch').toBeLessThanOrEqual(2)
});

test('every text follows the pair\'s faces', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(route + '?theme=neo-theme-mnemosyne-dark');

    const desk = page.locator('.middle-watch');

    await expect(desk).toBeVisible();
    await expect(page.locator('.mw-watch .neo-timeline-tick-label')).toContainText(['00:00', '01:00', '02:00', '03:00']);
    await expect(page.locator('.mw-threads .neo-grid-header-button .neo-button-text').first()).toBeVisible();
    await expect(page.locator('.mw-log .neo-list-item').first()).toBeVisible();
    await expect(page.locator('.mw-kept .neo-list-item').first()).toBeVisible();

    await expect.poll(() => desk.evaluate(root => [...new Set([...root.querySelectorAll('*')]
        .filter(node => [...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent.trim()))
        .map(node => getComputedStyle(node).fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '')))]
        .filter(family => !['Source Code Pro', 'Source Sans 3', 'Source Serif 4'].includes(family))), 'the faces beyond the pair').toEqual([])
});

test('at night a rule shows on the lit pane', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(route + '?theme=neo-theme-mnemosyne-dark');

    const lit  = page.locator('.mw-pane.mw-lit'),
          rule = page.locator('.mw-log .neo-list-item').nth(1);

    await expect(lit).toBeVisible();
    await expect(rule).toBeVisible();

    await expect.poll(async () => {
        const [line, ground] = await Promise.all([
            rule.evaluate(node => getComputedStyle(node).borderTopColor),
            lit.evaluate(node => getComputedStyle(node).backgroundColor)
        ]);

        return [alphaOf(line) > 0, line !== ground]
    }, 'the rule: a visible colour that is not the lit pane\'s own').toEqual([true, true])
});

test('the Reading field and the log share one decimal sign in en-US and de-DE', async ({browser}) => {
    for (const [locale, sign] of [['en-US', '.'], ['de-DE', ',']]) {
        const context = await browser.newContext({locale});
        const page    = await context.newPage();

        try {
            await page.setViewportSize({width: 1440, height: 900});
            await page.goto(route);

            const readingInput = field(page, 'reading'),
                  logValue     = page.locator('.mw-log .mw-log-value').filter({hasText: /\d[.,]\d/}).first();

            await expect(readingInput).toBeVisible();
            await expect(readingInput).toHaveAttribute('type', 'text');
            await expect(readingInput).toHaveAttribute('inputmode', 'decimal');
            await expect(logValue).toBeVisible();

            const cdp = await context.newCDPSession(page);

            let paintedReading = '';

            await expect.poll(async () => {
                const {root}   = await cdp.send('DOM.getDocument', {depth: -1}),
                      {nodeId} = await cdp.send('DOM.querySelector', {
                          nodeId  : root.nodeId,
                          selector: '.mw-record input[name="reading"]'
                      });

                if (!nodeId) {
                    return ''
                }

                const {node}  = await cdp.send('DOM.describeNode', {nodeId}),
                      {nodes} = await cdp.send('Accessibility.getFullAXTree'),
                      byId    = new Map(nodes.map(ax => [ax.nodeId, ax])),
                      axInput = nodes.find(ax => ax.backendDOMNodeId === node.backendNodeId),
                      queue   = axInput ? [...(axInput.childIds || [])] : [];

                paintedReading = '';

                while (queue.length > 0) {
                    const current = byId.get(queue.shift());

                    if (!current) {
                        continue
                    }

                    if (current.role?.value === 'StaticText' && current.name?.value) {
                        paintedReading = current.name.value;
                        break
                    }

                    if (current.childIds?.length) {
                        queue.push(...current.childIds)
                    }
                }

                return paintedReading
            }, `${locale}: the Reading field's painted StaticText in the accessibility tree`).toMatch(/^\d+[.,]\d+$/);

            const logReading  = (await logValue.textContent()).trim(),
                  readingSign = paintedReading.match(/[.,]/)?.[0],
                  logSign     = logReading.match(/[.,]/)?.[0];

            expect(readingSign, `${locale}: Reading painted "${paintedReading}"`).toBe(sign);
            expect(logSign, `${locale}: log painted "${logReading}"`).toBe(sign);
            expect(readingSign, `${locale}: Reading ("${paintedReading}") and log ("${logReading}") share one decimal sign`).toBe(logSign);

            if (locale === 'de-DE') {
                await readingInput.click();
                await readingInput.fill('');
                await readingInput.pressSequentially('2,');
                await expect(readingInput).toHaveValue('2,');
                await readingInput.pressSequentially('6');
                await expect(readingInput).toHaveValue('2,6');
                await expect(page.locator('.mw-log .mw-log-value').filter({hasText: '2,6 bar'}).first()).toBeVisible()
            }

            await cdp.detach()
        } finally {
            await context.close()
        }
    }
});
