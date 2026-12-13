import {expect, test} from '@playwright/test';
import {threads}      from '../../../../examples/theme/middleWatch/logbook.mjs';

const route = '/examples/theme/middleWatch/index.html';
const plans = threads.filter(thread => thread.planned);

/**
 * @summary Opens the desk held at 03:12, the still most of this file reads, in the theme the address names, if any.
 * A desk runs its last 48 minutes by itself unless its address holds the clock or its visitor prefers reduced motion.
 * @param {import('@playwright/test').Page} page
 * @param {String} [theme]
 * @returns {Promise<import('@playwright/test').Response|null>}
 */
const openHeld = (page, theme) => page.goto(`${route}?clock=held${theme ? `&theme=${theme}` : ''}`);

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
    await openHeld(page);

    const desk = page.locator('.middle-watch');

    await expect(desk).toHaveClass(/neo-theme-mnemosyne-dark/);
    await expect(page.locator('.mw-title')).toHaveText('Middle Watch');
    await expect(page.locator('.mw-clock')).toHaveText('03:12');

    // The four hours, the now line in each lane, and an area with nothing open
    await expect(page.locator('.mw-watch .neo-timeline-tick-label')).toContainText(['00:00', '01:00', '02:00', '03:00']);
    await expect(page.locator('.mw-watch .neo-timeline-cell .neo-timeline-now')).toHaveCount(4);
    await expect(page.locator('.mw-threads .mw-area .mw-quiet')).toHaveText('Nothing open. The channel is quiet.');

    await openHeld(page, 'neo-theme-neo-light');

    // A light launch is the relief's page of the same record
    await expect(desk).toHaveClass(/neo-theme-neo-light/);
    await expect(page.locator('.mw-title')).toHaveText('Middle Watch');
    await expect(page.locator('.mw-where')).toContainText('handover to the morning watch');
    await expect(page.locator('.mw-threads .neo-is-modified')).toHaveCount(0)
});

test('an edit stays open until its thread is tied', async ({page}) => {
    await openHeld(page);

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
    await openHeld(page);

    await page.locator('.mw-record .neo-combobox .neo-field-trigger').click();
    await page.getByRole('option', {name: 'Tied'}).click();

    await expect(page.locator('.mw-record-kicker')).toHaveText('Engine room · tied at 03:12');
    await expect(row(page, 'Port generator: oil pressure')).toHaveClass(/mw-tied/);
    await expect(page.locator('.mw-kept .neo-list-item').first()).toHaveText('03:12Port generator: oil pressure');
    await expect(page.locator('.mw-threads .neo-is-modified')).toHaveCount(0);
    await expect(page.getByRole('button', {name: 'Tie this thread'})).toBeDisabled()
});

test('handing over keeps what is open and turns the night into day', async ({page}) => {
    await openHeld(page);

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

    // At 04:00 a check planned for 04:00 is due and leans, and one planned for 05:45 is not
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
    // The watch wrote 04:00 as the next check at 03:31
    await expect(field(page, 'nextCheck')).toHaveValue('04:00');
    // What was kept stays kept, below the three threads the watch tied from 03:43 to 03:47
    await expect(kept).toHaveText([
        '03:47Fuel transfer to the day tank: 89 %',
        '03:46Purifier 2 back in service',
        '03:43Crossing traffic: passed astern of her',
        ...keptTonight
    ]);

    // The watch is over: no hour is still to stand
    await expect(page.locator('.mw-watch .neo-timeline-now')).toHaveCount(0);
    await expectOnlyTheFocusRingBlue(page);

    await page.getByRole('button', {name: 'Accept the handover'}).click();

    await expect(desk).toHaveClass(/neo-theme-mnemosyne-dark/);
    await expect(page.locator('.mw-clock')).toHaveText('03:12');
    await expect(page.locator('.mw-threads .mw-due')).toHaveCount(0);
    // A new watch opens the logbook's record again: the last watch's edit is not carried into it
    await expect(field(page, 'heldBy')).toHaveValue('Second engineer')
});

test('under a theme with one scheme the watch still changes hands, both ways', async ({page}) => {
    await openHeld(page, 'neo-theme-cyberpunk');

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
    // A new watch opens the logbook's record again: the last watch's edit is not carried into it
    await expect(field(page, 'heldBy')).toHaveValue('Second engineer')
});

test('the pane you are in is the only lit one, and only the focus ring is blue', async ({page}) => {
    await openHeld(page);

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
    await openHeld(page);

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
    await openHeld(page);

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

test('at the cover camera\'s width the header keeps the clock, the Run button, the switcher and the handover in its first row', async ({page}) => {
    await page.setViewportSize({width: 960, height: 540});

    const title   = page.locator('.mw-title'),
          sameRow = async selector => {
              const [a, b] = await Promise.all([title.boundingBox(), page.locator(selector).boundingBox()]);

              return Math.abs(a.y + a.height / 2 - b.y - b.height / 2) < a.height
          };

    // The button reads Run on a held desk and Hold on a desk that runs; a desk that runs stands at 03:12 for its rest
    for (const [label, address, button] of [['held', `${route}?clock=held`, 'Run'], ['running', route, 'Hold']]) {
        await page.goto(address);
        await expect(title).toHaveText('Middle Watch');
        await expect(page.locator('.mw-run'), label).toHaveText(button);
        await expect(page.locator('.mw-clock'), label).toHaveText('03:12');

        for (const [name, selector] of [
            ['the clock',      '.mw-clock'],
            ['the Run button', '.mw-run'],
            ['the switcher',   '.mw-header .neo-themeswitcher'],
            ['the handover',   '.mw-handover']
        ]) {
            await expect.poll(() => sameRow(selector), `${label}: ${name}`).toBe(true)
        }
    }
});

test('cover-width form rows still align', async ({page}) => {
    const themes    = ['neo-theme-neo-dark', 'neo-theme-neo-light', 'neo-theme-mnemosyne-dark'],
          viewports = [{width: 1440, height: 900}, {width: 960, height: 540}];

    for (const viewport of viewports) {
        await page.setViewportSize(viewport);

        for (const theme of themes) {
            await openHeld(page, theme);
            await expect(page.locator('.middle-watch')).toHaveClass(new RegExp(theme));

            if (viewport.width === 960 && theme !== 'neo-theme-mnemosyne-dark') {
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

                // A time column's header ends where its times end. A spaced header's last letter carries its spacing too.
                // The fog bank is open at 03:12 and at 04:00 and keeps both times; the crossing is tied by the relief
                const textRight = node => {
                    const range = document.createRange();

                    range.selectNodeContents(node);
                    return range.getBoundingClientRect().right - (parseFloat(getComputedStyle(node).letterSpacing) || 0)
                };

                for (const [index, name] of [[2, 'since'], [3, 'nextCheck']]) {
                    const header = await page.locator('.mw-threads .neo-grid-header-button .neo-button-text').nth(index).evaluate(textRight),
                          cell   = await row(page, 'Fog bank ahead').locator(`[data-field="${name}"]`).evaluate(textRight);

                    expect(Math.abs(header - cell), `${theme}: the ${name} header over its times`).toBeLessThanOrEqual(1.5)
                }
            }
        }
    }
});

test('planned fields fit at both widths', async ({page}) => {
    const themes    = ['neo-theme-neo-dark', 'neo-theme-neo-light', 'neo-theme-mnemosyne-dark'],
          viewports = [{width: 1440, height: 900}, {width: 960, height: 540}];

    expect(plans).toHaveLength(8);

    for (const viewport of viewports) {
        await page.setViewportSize(viewport);

        for (const theme of themes) {
            await openHeld(page, theme);

            for (const thread of plans) {
                await row(page, thread.title).click();
                await expect(page.locator('.mw-record-title')).toHaveText(thread.title);
                await expect.poll(() => field(page, 'planned').evaluate(node => node.scrollWidth <= node.clientWidth),
                    `${theme} at ${viewport.width}x${viewport.height}: ${thread.title} shows its Planned value`).toBe(true)
            }
        }
    }
});

test('at phone width the desk stacks and a thread is still edited and tied', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await openHeld(page);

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
    await openHeld(page, 'neo-theme-mnemosyne-dark');

    const lit  = page.locator('.mw-pane.mw-lit'),
          rest = page.locator('.mw-pane:not(.mw-lit)').first();

    await expect(page.locator('.middle-watch')).toHaveClass(/neo-theme-mnemosyne-dark/);
    await expect(lit).toBeVisible();
    await expect(rest).toBeVisible();

    // The lit pane is under the lamp: its paper is one radial gradient, where the wall's lit pane had a linear one too
    await expect.poll(async () => {
        const {backgroundImage, boxShadow} = await lit.evaluate(paint);

        return [backgroundImage.includes('linear-gradient'), backgroundImage.includes('radial-gradient'), visibleShadowLayers(boxShadow) >= 2]
    }, 'the lit pane under the lamp: a radial gradient and no linear one, two visible shadows').toEqual([false, true, true]);

    await expect.poll(async () => (await rest.evaluate(paint)).backgroundImage, 'a pane at rest').toBe('none')
});

test('by day the sheet you read lifts', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await openHeld(page, 'neo-theme-mnemosyne-light');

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
    await openHeld(page, 'neo-theme-mnemosyne-dark');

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
    await openHeld(page, 'neo-theme-mnemosyne-dark');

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
    await openHeld(page, 'neo-theme-mnemosyne-dark');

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
            await openHeld(page);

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

/*
 * The ship's clock runs.
 *
 * A desk opened without `clock=held`, by a visitor who does not prefer reduced motion, stands at 03:12 for `restMs`
 * (4 s) and then moves its clock a minute per `minuteMs` (1250 ms, so the last 48 minutes take a minute). The Run
 * button has no rest. The viewport lives in the App Worker, so the tests that need a run open the desk held, shorten
 * the minute there, as the other specs of this folder set the configs of the example they open, and click Run.
 * `restMs` is read when a watch opens: set later, it does not shorten the rest of the watch already open.
 */

/** @summary The App Worker of a page. */
const appWorker = page => page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));

/** @summary A text as a reader sees it: one line, one space between words. */
const squash = text => text.replace(/\s+/g, ' ').trim();

/**
 * @summary Sets configs of the desk's viewport in the App Worker, where it lives.
 * @param {import('@playwright/test').Page} page
 * @param {Object} configs
 * @returns {Promise<void>}
 */
async function setDesk(page, configs) {
    const id     = await page.locator('.middle-watch').getAttribute('id'),
          worker = appWorker(page);

    expect(worker, 'the example runs its own App Worker').toBeDefined();
    await worker.evaluate(([id, configs]) => {Neo.getComponent(id).set(configs)}, [id, configs])
}

/**
 * @summary Opens the desk and shortens its minute.
 * @param {import('@playwright/test').Page} page
 * @param {Object}  options
 * @param {Boolean} [options.held=false] Holds the clock at 03:12 until its Run button lets it go
 * @param {Number}  options.minuteMs     Milliseconds one minute on the ship's clock takes
 * @returns {Promise<void>}
 */
async function openDesk(page, {held = false, minuteMs}) {
    await page.goto(held ? `${route}?clock=held` : route);
    await expect(page.locator('.mw-clock')).toBeVisible();
    await setDesk(page, {minuteMs})
}

/**
 * @summary Opens the desk held, shortens its minute and lets the clock go with its Run button, which has no rest.
 * @param {import('@playwright/test').Page} page
 * @param {Number} minuteMs Milliseconds one minute on the ship's clock takes
 * @returns {Promise<void>}
 */
async function runDesk(page, minuteMs) {
    await openDesk(page, {held: true, minuteMs});
    await page.locator('.mw-run').click();
    await expect(page.locator('.mw-run')).toHaveText('Hold')
}

/**
 * @summary Records what a view transition hands to its snapshot layers: the `Element.animate()` calls that name a
 * pseudo-element. Installed before the page opens.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<void>}
 */
const watchLayers = page => page.addInitScript(() => {
    const animate = Element.prototype.animate;

    globalThis.layers = [];

    Element.prototype.animate = function(keyframes, options) {
        options?.pseudoElement && globalThis.layers.push({keyframes, options});

        return animate.call(this, keyframes, options)
    }
});

/** @summary The effects a view transition has registered so far, the old layer's before the new one's. */
const readLayers = page => page.evaluate(() => globalThis.layers);

/**
 * @summary Holds a running clock at a time with its Hold button. The minutes run at their own speed until three are
 * left to the time, then slowly enough for a click to land in the minute that matters.
 * @param {import('@playwright/test').Page} page
 * @param {String} time `HH:MM`, at least three minutes into the hour
 * @returns {Promise<void>}
 */
async function holdAt(page, time) {
    const reached = at => page.waitForFunction(at => document.querySelector('.mw-clock').textContent >= at, at, {polling: 'raf', timeout: 30000});

    await reached(`${time.slice(0, 3)}${String(Number(time.slice(3)) - 3).padStart(2, '0')}`);
    await setDesk(page, {minuteMs: 700});
    await reached(time);
    await page.locator('.mw-run').click();
    await expect(page.locator('.mw-run')).toHaveText('Run')
}

/**
 * @summary Reads the desk as the watch's table has it: the clock, the counts, the rows that are due, tied and carried,
 * the bars of the timeline, the kept list, and the selected thread's record, readings and log. One snapshot of the
 * page, so a desk still changing cannot give two halves of two moments.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
const readDesk = page => page.evaluate(() => {
    const count = selector => document.querySelectorAll(selector).length,
          text  = node => node ? node.textContent.replace(/\s+/g, ' ').trim() : null,
          texts = selector => [...document.querySelectorAll(selector)].map(text),
          value = name => document.querySelector(`.mw-record input[name="${name}"]`)?.value ?? null;

    return {
        bars     : {
            carried: count('.mw-watch .neo-timeline-bar.mw-bar-carried'),
            open   : count('.mw-watch .neo-timeline-bar.mw-bar-open'),
            tied   : count('.mw-watch .neo-timeline-bar.mw-bar-tied')
        },
        carried  : texts('.mw-threads .neo-grid-row.mw-carried [data-field="label"]'),
        clock    : text(document.querySelector('.mw-clock')),
        counts   : text(document.querySelector('.mw-pane .mw-count')),
        due      : texts('.mw-threads .neo-grid-row.mw-due [data-field="label"]'),
        hint     : text(document.querySelector('.mw-hint')),
        kept     : texts('.mw-kept .neo-list-item'),
        log      : texts('.mw-log .neo-list-item').slice(0, 3),
        modified : count('.mw-threads .neo-is-modified'),
        nextCheck: value('nextCheck'),
        reading  : value('reading'),
        readings : count('.mw-trend-dot'),
        tied     : texts('.mw-threads .neo-grid-row.mw-tied [data-field="label"]'),
        title    : text(document.querySelector('.mw-record-title'))
    }
});

/** @summary The kept list from 03:47 on: three threads the watch tied, above the five the night began with. */
const keptRows = [
    '03:47Fuel transfer to the day tank: 89 %',
    '03:46Purifier 2 back in service',
    '03:43Crossing traffic: passed astern of her',
    '02:10Fire round, accommodation',
    '02:00Position fix',
    '01:30Lashing round, hold 2',
    '01:12Course altered to 214° at waypoint 7',
    '00:48Bilge alarm aft: the sensor, not water'
];

/** @summary The threads that are tied from 03:47 on, by row: five the night began with, three the watch tied. */
const tiedRows = [
    'Crossing traffic, starboard bow',
    'Course altered to 214°',
    'Position fix',
    'Fuel transfer to the day tank',
    'Purifier 2 back in service',
    'Bilge alarm aft: the sensor',
    'Lashing round, hold 2',
    'Fire round, accommodation'
];

/**
 * @summary What the desk reads at 03:33, the minute the crossing's bearing steadies again: the watch has written four
 * lines since 03:12 and the desk followed the last of them to the crossing, whose next check, written with that
 * reading, is 03:36 and not due. Nothing is tied yet, and everything the watch wrote is an open edit.
 */
const at0333 = {
    bars   : {carried: 2, open: 6, tied: 5},
    carried: ['Port generator: oil pressure', 'Pilot ladder, starboard, 06:30'],
    clock  : '03:33',
    counts : '6 open · 2 carried over · 5 tied',
    due    : [],
    hint   : 'Not kept yet: next check, reading',
    kept   : keptRows.slice(3),
    log    : [
        '03:36Next check',
        '03:33Bearing steady again. Master called.',
        '03:33Closest point of approach, under the limit0.4 nm'
    ],
    modified : expect.any(Number),
    nextCheck: '03:36',
    reading  : '0.4',
    readings : 5,
    tied     : tiedRows.filter(title => !['Crossing traffic, starboard bow', 'Fuel transfer to the day tank', 'Purifier 2 back in service'].includes(title)),
    title    : 'Crossing traffic, starboard bow'
};

/**
 * @summary What the relief reads at 04:00, however the desk got there. The watch's table says three open, two carried
 * over and eight tied; the port generator and the fog bank are due; the desk, left to the watch, shows the port
 * generator, whose check is due; nothing is left open.
 */
const relief = {
    bars     : {carried: 2, open: 3, tied: 8},
    carried  : ['Port generator: oil pressure', 'Pilot ladder, starboard, 06:30'],
    clock    : '04:00',
    counts   : '3 open · 2 carried over · 8 tied',
    due      : ['Fog bank ahead', 'Port generator: oil pressure'],
    hint     : 'Everything here is kept.',
    kept     : keptRows,
    log      : ['04:00Next check, due', '03:31Reading, under the limit2.8 bar', '03:10Reading, under the limit2.9 bar'],
    modified : 0,
    nextCheck: '04:00',
    reading  : '2.8',
    readings : 6,
    tied     : tiedRows,
    title    : 'Port generator: oil pressure'
};

/**
 * @summary What the desk reads from 03:47 to 03:49: the watch has written its line for 03:47 and none follows before
 * 03:50. The fog bank is the thread the watch turned the desk to last (03:41), and edits written by the watch are
 * still open.
 */
const at0347 = {
    bars   : {carried: 2, open: 3, tied: 8},
    carried: ['Port generator: oil pressure', 'Pilot ladder, starboard, 06:30'],
    clock  : expect.stringMatching(/^03:4[789]$/),
    counts : '3 open · 2 carried over · 8 tied',
    due    : [],
    // The watch rewrote the fog bank's note for the relief at 03:41: an open edit like its reading and next check
    hint: 'Not kept yet: next check, the note for the relief, reading',
    kept: keptRows,
    log : [
        '03:50Next check',
        '03:41Speed 10 knots. Fog signal on, second radar on.',
        '03:41Range to the bank, under the limit0.8 nm'
    ],
    modified : expect.any(Number),
    nextCheck: '03:50',
    reading  : '0.8',
    readings : 5,
    tied     : tiedRows,
    title    : 'Fog bank ahead'
};

/**
 * @summary The record itself, as the App Worker holds it: every thread with what the watch and the visitor wrote.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object[]>}
 */
const readThreads = async page => appWorker(page).evaluate(id => Neo.getComponent(id).getStateProvider().getStore('threads').getThreads()
    .map(({heldBy, id, keptAs, log, nextCheck, planned, reading, state, tiedAt}) => ({
        heldBy, id, keptAs, log: log.map(entry => ({...entry})), nextCheck, planned, reading, state, tiedAt
    })), await page.locator('.middle-watch').getAttribute('id'));

test('a desk runs unless its address holds the clock or its visitor prefers reduced motion', async ({browser}) => {
    for (const {label, query, reducedMotion, runs} of [
        {label: 'an open address and a visitor',      query: '',            reducedMotion: 'no-preference', runs: true},
        {label: 'an address that holds the clock',     query: '?clock=held', reducedMotion: 'no-preference', runs: false},
        {label: 'a visitor who prefers reduced motion', query: '',           reducedMotion: 'reduce',        runs: false}
    ]) {
        const context = await browser.newContext({reducedMotion}),
              page    = await context.newPage();

        try {
            await page.goto(route + query);

            // The button says what the clock does: it holds a clock that runs, and runs a clock that is held
            await expect(page.locator('.mw-run'), `${label}: the button`).toHaveText(runs ? 'Hold' : 'Run');

            // A desk that runs stands at 03:12 for its rest first, so all three open on the still
            await expect(page.locator('.mw-clock'), `${label}: the still`).toHaveText('03:12');
            await expect(page.locator('.mw-relief'), `${label}: the relief`).toHaveText('relief at 04:00, in 48 min')
        } finally {
            await context.close()
        }
    }
});

test('a desk that opens running stands at 03:12 for its rest, then moves', async ({page}) => {
    await page.goto(route);

    const clock = page.locator('.mw-clock'),
          run   = page.locator('.mw-run');

    await expect(clock).toBeVisible();

    const visible = Date.now();

    // The rest is 4 s, and the first minute comes 1.25 s after it
    for (const since of [1500, 3000]) {
        await expect.poll(() => Date.now() - visible, {intervals: [100]}).toBeGreaterThanOrEqual(since);
        await expect(clock, `${since} ms after the desk is visible: the clock`).toHaveText('03:12');
        await expect(run,   `${since} ms after the desk is visible: the button`).toHaveText('Hold')
    }

    await expect(clock).not.toHaveText('03:12', {timeout: 4000})
});

test('the clock runs the last 48 minutes by itself and the relief reads the record at 04:00', async ({page}) => {
    await watchLayers(page);
    await runDesk(page, 5);

    await expect(page.locator('.mw-clock')).toHaveText('04:00', {timeout: 15000});

    // The scheme turns by itself where the theme has both
    await expect(page.locator('.middle-watch')).toHaveClass(/neo-theme-mnemosyne-light/);
    await expect(page.locator('.mw-where')).toContainText('handover to the morning watch');
    await expect(page.locator('.mw-run')).toBeHidden();
    await expect.poll(() => readDesk(page)).toEqual(relief);

    // The relief opens on the port generator, whose check is due
    await expect(row(page, 'Port generator: oil pressure')).toHaveClass(/neo-selected/);
    await expect(row(page, 'Port generator: oil pressure')).toHaveClass(/mw-due/);
    await expect(row(page, 'Fog bank ahead')).toHaveClass(/mw-due/);

    // The day rose over the desk from the bottom edge, once: both snapshot layers, the new one masked
    await expect.poll(async () => (await readLayers(page)).map(({options}) => options.pseudoElement))
        .toEqual(['::view-transition-old(root)', '::view-transition-new(root)']);
    expect((await readLayers(page))[1].keyframes[0].maskImage).toMatch(/^linear-gradient\(to top,/)
});

/**
 * @summary The pilot ladder's next check as the App Worker holds it: what its record says, and what the store keeps
 * as its saved value.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{kept: String, value: String}>}
 */
const readPilotLadder = async page => appWorker(page).evaluate(id => {
    const store  = Neo.getComponent(id).getStateProvider().getStore('threads'),
          record = store.get('deck-1');

    return {kept: store.getSavedValue(record, 'nextCheck'), value: record.nextCheck}
}, await page.locator('.middle-watch').getAttribute('id'));

/**
 * @summary Lets the clock reach 04:00 while a grid cell holds a draft no key has committed: the pilot ladder's next
 * check, typed and left focused. The Run button's click is dispatched, not pressed: a press would take the focus out
 * of the cell, and a focus leave commits a valid draft by itself.
 * @param {import('@playwright/test').Page} page
 * @param {String} draft What is typed into the cell
 * @returns {Promise<void>}
 */
async function reliefWithDraft(page, draft) {
    const editor = page.locator('.neo-grid-editor input');

    await openDesk(page, {held: true, minuteMs: 5});
    await row(page, 'Pilot ladder, starboard').locator('[data-field="nextCheck"]').dblclick();
    await editor.fill(draft);
    await expect(editor).toBeFocused();
    expect(await readPilotLadder(page), 'the draft is not in the record yet').toEqual({kept: '05:45', value: '05:45'});

    await page.locator('.mw-run').dispatchEvent('click');
    await expect(page.locator('.middle-watch')).toHaveClass(/neo-theme-mnemosyne-light/, {timeout: 15000});
    await expect(page.locator('.mw-clock')).toHaveText('04:00')
}

test('a valid edit still focused in a grid cell when the clock reaches 04:00 is kept by the relief', async ({page}) => {
    await reliefWithDraft(page, '05:53');

    // The record and what the store keeps both read what the cell said, and nothing is left open
    await expect.poll(() => readPilotLadder(page)).toEqual({kept: '05:53', value: '05:53'});
    await expect(row(page, 'Pilot ladder, starboard').locator('[data-field="nextCheck"]')).toHaveText('05:53');
    await expect(page.locator('.neo-grid-editor')).toHaveCount(0);
    await expect(page.locator('.mw-threads .neo-is-modified')).toHaveCount(0);
    await expect(field(page, 'nextCheck')).toHaveValue('05:53');
    await expect(page.locator('.mw-hint')).toHaveText('Everything here is kept.')
});

test('an invalid draft still focused when the clock reaches 04:00 is not written', async ({page}) => {
    await reliefWithDraft(page, '05:61');

    // The cell's own check refuses the draft as it refuses Enter: its edit stays open, and the record and what the
    // store keeps read what they read before
    await expect(page.locator('.neo-grid-editor input')).toHaveValue('05:61');
    await expect.poll(() => readPilotLadder(page)).toEqual({kept: '05:45', value: '05:45'});
    await expect(page.locator('.mw-threads .neo-is-modified')).toHaveCount(0);
    await expect(field(page, 'nextCheck')).toHaveValue('05:45');
    await expect(page.locator('.mw-hint')).toHaveText('Everything here is kept.')
});

test('a new watch drops a draft the relief left open, and the grid edits again', async ({page}) => {
    const editor = page.locator('.neo-grid-editor input'),
          next   = row(page, 'Fog bank ahead').locator('[data-field="nextCheck"]');

    await reliefWithDraft(page, '05:61');
    await page.getByRole('button', {name: 'Accept the handover'}).click();
    await expect(page.locator('.middle-watch')).toHaveClass(/neo-theme-mnemosyne-dark/, {timeout: 15000});
    await expect(page.locator('.mw-clock')).toHaveText('03:12');

    // The old draft belongs to the last watch: another thread's cell opens an editor, and Enter writes its value
    await next.dblclick();
    await expect(editor).toHaveCount(1);
    await editor.fill('03:40');
    await page.keyboard.press('Enter');

    await expect(next).toHaveText('03:40');
    await expect(editor).toHaveCount(0);
    await expect.poll(async () => (await readThreads(page)).find(({id}) => id === 'nav-2').nextCheck).toBe('03:40')
});

test('Hold stops the clock where it stands and Run lets it go on', async ({page}) => {
    await runDesk(page, 200);

    const clock = page.locator('.mw-clock'),
          run   = page.locator('.mw-run');

    // Run has no rest: the first minute comes in one minuteMs, not after the 4 s a new watch stands still
    await expect(clock).not.toHaveText('03:12', {timeout: 1500});
    await run.click();
    await expect(run).toHaveText('Run');

    // The minute that was on its way lands, then nothing moves
    await page.waitForTimeout(300);

    const held = await clock.textContent();

    await page.waitForTimeout(700);
    await expect(clock).toHaveText(held);
    await expect(run).toHaveText('Run');

    await run.click();
    await expect(run).toHaveText('Hold');
    await expect(clock).not.toHaveText(held, {timeout: 1500})
});

test('held in the middle of the run, the desk reads what the watch wrote about the crossing', async ({page}) => {
    await runDesk(page, 150);
    await holdAt(page, '03:33');

    // The desk followed the watch to the crossing the watch wrote about at 03:26
    await expect(page.locator('.mw-record-title')).toHaveText('Crossing traffic, starboard bow');
    await expect(row(page, 'Crossing traffic, starboard bow')).toHaveClass(/neo-selected/);

    // The newest lines are on top: the master was called after the reading that went under the limit
    const lines   = (await page.locator('.mw-log .neo-list-item').allTextContents()).map(squash),
          called  = lines.findIndex(line => line.includes('Bearing steady again. Master called.')),
          reading = lines.findIndex(line => line.includes('Closest point of approach, under the limit') && line.includes('0.4 nm'));

    expect(called,  `the call in ${JSON.stringify(lines)}`).toBeGreaterThanOrEqual(0);
    expect(reading, `the reading in ${JSON.stringify(lines)}`).toBeGreaterThan(called);

    // Nothing is tied before 03:43
    await expect(page.locator('.mw-pane', {has: page.locator('.mw-kept')}).locator('.mw-count')).toHaveText('5 tied');
    await expect(page.locator('.mw-kept .neo-list-item')).toHaveCount(5);

    // The grid row, the record, the trend, the log, the bar and the kept list agree with the table
    await expect.poll(() => readDesk(page)).toEqual(at0333);
    await expect(page.locator('.mw-watch .neo-timeline-bar-highlighted')).toHaveAttribute('data-event-id', 'nav-1')
});

test('held at 03:47, the grid, the record, the trend, the log, the bars and the kept list agree with the table', async ({page}) => {
    await runDesk(page, 150);
    await holdAt(page, '03:47');

    await expect.poll(() => readDesk(page)).toEqual(at0347);

    // What the watch wrote is still an open edit, and the bar of the thread the desk turned to is the lit one
    expect((await readDesk(page)).modified).toBeGreaterThan(0);
    await expect(row(page, 'Fog bank ahead')).toHaveClass(/neo-selected/);
    await expect(page.locator('.mw-watch .neo-timeline-bar-highlighted')).toHaveAttribute('data-event-id', 'nav-2')
});

test('a thread the visitor picks stays selected while the watch writes about the others', async ({page}) => {
    // Held at 03:12 so the pick comes before the watch writes at 03:26; the Run button lets the clock go
    await openDesk(page, {held: true, minuteMs: 40});

    const title = page.locator('.mw-record-title');

    await row(page, 'Deck light 3 out, port side').click();
    await expect(title).toHaveText('Deck light 3 out, port side');
    await page.locator('.mw-run').click();
    await expect(page.locator('.mw-run')).toHaveText('Hold');

    // The watch has written at 03:26 and the desk has not turned
    await page.waitForFunction(() => document.querySelector('.mw-clock').textContent >= '03:27', null, {polling: 'raf', timeout: 20000});
    await expect(title).toHaveText('Deck light 3 out, port side');

    await expect(page.locator('.mw-clock')).toHaveText('04:00', {timeout: 15000});
    await expect(page.locator('.middle-watch')).toHaveClass(/neo-theme-mnemosyne-light/);
    await expect(title).toHaveText('Deck light 3 out, port side');
    await expect(row(page, 'Deck light 3 out, port side')).toHaveClass(/neo-selected/)
});

test('every way to 04:00 reads one record: the run, the button at 03:12 and mid-run, a scheme switch, a light opening', async ({browser}) => {
    const context = await browser.newContext(),
          records = {},
          ways    = {
              'the run that ended by itself': page => runDesk(page, 5),

              'the button at 03:12': async page => {
                  await openHeld(page);
                  await page.getByRole('button', {name: 'Hand over the watch'}).click()
              },

              'the button in the middle of the run': async page => {
                  await runDesk(page, 150);
                  await page.waitForFunction(() => document.querySelector('.mw-clock').textContent >= '03:20', null, {polling: 'raf', timeout: 20000});
                  await page.getByRole('button', {name: 'Hand over the watch'}).click()
              },

              'a scheme switch': async page => {
                  await openHeld(page);
                  await expect(page.locator('.mw-clock')).toBeVisible();
                  await setDesk(page, {theme: 'neo-theme-mnemosyne-light'})
              },

              'an opening in the light scheme': page => page.goto(`${route}?theme=neo-theme-mnemosyne-light`)
          };

    try {
        for (const [way, drive] of Object.entries(ways)) {
            const page = await context.newPage();

            await drive(page);
            await expect(page.locator('.middle-watch'), way).toHaveClass(/neo-theme-mnemosyne-light/, {timeout: 15000});
            await expect(page.locator('.mw-clock'), way).toHaveText('04:00');
            await expect.poll(() => readDesk(page), {message: way}).toEqual(relief);

            // The relief has the record: no hour is still to stand, no watch runs under it, and the clock is not the
            // desk's to move
            await expect(page.locator('.mw-watch .neo-timeline-now'), way).toHaveCount(0);
            await expect(page.locator('.mw-run'), way).toBeHidden();

            records[way] = await readThreads(page)
        }

        // The record itself, thread by thread, is the same whichever way the relief got there
        const ran = records['the run that ended by itself'];

        // Two empty records would be equal too: one thread's end state is pinned, the crossing the watch tied at 03:43
        expect(ran).toHaveLength(13);
        expect(ran.find(({id}) => id === 'nav-1')).toMatchObject({keptAs: 'Crossing traffic: passed astern of her', nextCheck: '', state: 'tied', tiedAt: '03:43'});
        expect(ran.find(({id}) => id === 'nav-1').log.at(-1)).toEqual({text: 'Past and clear. Back on 214°.', time: '03:43'});

        for (const [way, record] of Object.entries(records)) {
            expect(record, way).toEqual(ran)
        }
    } finally {
        await context.close()
    }
});

test('a new watch opens the logbook\'s record at 03:12 again, and runs again on a desk that runs', async ({page}) => {
    await runDesk(page, 5);
    await expect(page.locator('.middle-watch')).toHaveClass(/neo-theme-mnemosyne-light/, {timeout: 15000});
    await expect(page.locator('.mw-clock')).toHaveText('04:00');

    // A held desk opens with `running` off; the next watch is a desk that runs, takes no rest, and takes its minutes
    // slowly enough to be read
    await setDesk(page, {minuteMs: 2000, restMs: 0, running: true});
    await page.getByRole('button', {name: 'Accept the handover'}).click();

    await expect(page.locator('.middle-watch')).toHaveClass(/neo-theme-mnemosyne-dark/);
    await expect(page.locator('.mw-clock')).toHaveText('03:12');
    await expect(page.locator('.mw-run')).toHaveText('Hold');
    await expect(page.locator('.mw-pane .mw-count').first()).toHaveText('6 open · 2 carried over · 5 tied');
    await expect(page.locator('.mw-threads .mw-due')).toHaveCount(0);
    await expect(page.locator('.mw-record-title')).toHaveText('Port generator: oil pressure');
    await expect(page.locator('.mw-hint')).toHaveText('Not kept yet: next check, was 04:10');

    // And the clock goes on from there
    await expect(page.locator('.mw-clock')).not.toHaveText('03:12', {timeout: 10000})
});

test('the day rises from the bottom edge, and the next night falls from the top', async ({page}) => {
    await watchLayers(page);
    await openHeld(page);

    await page.getByRole('button', {name: 'Hand over the watch'}).click();
    await expect(page.locator('.middle-watch')).toHaveClass(/neo-theme-mnemosyne-light/);
    await expect.poll(async () => (await readLayers(page)).length).toBe(2);

    await page.getByRole('button', {name: 'Accept the handover'}).click();
    await expect(page.locator('.middle-watch')).toHaveClass(/neo-theme-mnemosyne-dark/);
    await expect.poll(async () => (await readLayers(page)).length).toBe(4);

    const layers = await readLayers(page);

    for (const [name, [old, fresh], towards, positions] of [
        ['the dawn', layers.slice(0, 2), 'to top',    ['0% 0%', '0% 100%']],
        ['the night', layers.slice(2),   'to bottom', ['0% 100%', '0% 0%']]
    ]) {
        expect([old, fresh].map(({options}) => options.pseudoElement), `${name}: both snapshot layers, the old one first`)
            .toEqual(['::view-transition-old(root)', '::view-transition-new(root)']);
        expect(fresh.keyframes[0].maskImage, `${name}: where the new state enters from`).toMatch(new RegExp(`^linear-gradient\\(${towards},`));
        expect(fresh.keyframes.map(frame => frame.maskPosition), `${name}: its mask crosses the viewport`).toEqual(positions);

        // The old state is the ground the band crosses
        old.keyframes.forEach(frame => expect(frame, `${name}: the old layer carries no mask`).not.toHaveProperty('maskImage'))
    }
});

/*
 * The lamp.
 *
 * At night the pane the visitor is in takes the light sibling of the desk's theme: it carries `mw-lamp` and that
 * theme's class, computes the light scheme and is paper with ink inside the dark wall. The other three panes stay the
 * wall. By day, and under a theme without a light sibling, no pane takes a theme.
 */

/** @summary The four panes by the name the desk's `lit` state gives them. */
const paneSelectors = {
    kept   : '.mw-pane:has(.mw-kept)',
    record : '.mw-pane.mw-record',
    threads: '.mw-pane:has(.mw-threads)',
    watch  : '.mw-pane:has(.mw-watch)'
};

/** @summary How a visitor enters each pane: a click on something only that pane holds. */
const enterPane = {
    kept   : page => page.locator('.mw-kept-foot').click(),
    record : page => page.locator('.mw-record-title').click(),
    threads: page => row(page, 'Fog bank ahead').click(),
    watch  : page => page.getByRole('heading', {exact: true, name: 'The watch'}).click()
};

/**
 * @summary What each pane is under, as one snapshot of the page: its lamp and lit classes, the theme classes it
 * carries itself, the scheme it computes, and the OKLCH lightness of its first heading. A canvas resolves the
 * heading's computed colour, whichever notation the theme wrote it in, to sRGB. Runs in the page.
 * @param {Object} selectors The panes' selectors by name
 * @returns {Object}
 */
function snapshotPanes(selectors) {
    const context   = Object.assign(document.createElement('canvas'), {height: 1, width: 1}).getContext('2d', {willReadFrequently: true}),
          linear    = value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
          lightness = colour => {
              context.clearRect(0, 0, 1, 1);
              context.fillStyle = colour;
              context.fillRect(0, 0, 1, 1);

              const [red, green, blue] = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map(value => linear(value / 255)),
                    l                  = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue),
                    m                  = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue),
                    s                  = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);

              return 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
          };

    return Object.fromEntries(Object.entries(selectors).map(([name, selector]) => {
        const pane = document.querySelector(selector);

        return [name, {
            ink   : lightness(getComputedStyle(pane.querySelector('h2, h3')).color),
            lamp  : pane.classList.contains('mw-lamp'),
            lit   : pane.classList.contains('mw-lit'),
            scheme: getComputedStyle(pane).colorScheme,
            themes: [...pane.classList].filter(cls => cls.startsWith('neo-theme-'))
        }]
    }))
}

/**
 * @summary Reads the panes once the desk has all four: a desk still opening has none to read.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
async function readPanes(page) {
    await expect(page.locator('.mw-pane')).toHaveCount(4);

    return page.evaluate(snapshotPanes, paneSelectors)
}

/**
 * @summary Waits until the lamp is in one pane, or in none, and every pane is under the scheme it belongs to. A pane
 * under the lamp carries `mw-lamp` and the light sibling's theme class and computes the light scheme; any other pane
 * carries neither and computes the scheme of the desk.
 * @param {import('@playwright/test').Page} page
 * @param {String|null} lamp   The pane under the lamp, or null for none
 * @param {String}      scheme The scheme every other pane computes
 * @param {String}      [when] What the desk is doing, for the message
 * @returns {Promise<void>}
 */
async function expectLamp(page, lamp, scheme, when = 'the lamp') {
    await expect.poll(async () => Object.fromEntries(Object.entries(await readPanes(page)).map(([name, pane]) => [name, {
        lamp  : pane.lamp,
        scheme: pane.scheme,
        themes: pane.themes
    }])), when).toEqual(Object.fromEntries(Object.keys(paneSelectors).map(name => [name, name === lamp ?
        {lamp: true,  scheme: 'light', themes: ['neo-theme-mnemosyne-light']} :
        {lamp: false, scheme,          themes: []}])))
}

/**
 * @summary The pane the desk's state says is lit, as the App Worker holds it.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String>}
 */
const litPane = async page => appWorker(page).evaluate(id => Neo.getComponent(id).getStateProvider().getData('lit'),
    await page.locator('.middle-watch').getAttribute('id'));

/**
 * @summary Waits until the lamp is in the pane the state says is lit, and returns that pane. A new watch lights the
 * pane its state names, which need not be the one the visitor was in.
 * @param {import('@playwright/test').Page} page
 * @param {String} scheme The scheme every other pane computes
 * @param {String} when   What the desk is doing, for the message
 * @returns {Promise<String>}
 */
async function expectLampInTheLitPane(page, scheme, when) {
    await expect.poll(async () => {
        const lit    = await litPane(page),
              panes  = await readPanes(page),
              lamped = Object.keys(panes).filter(name => panes[name].lamp);

        return lamped.length === 1 && lamped[0] === lit ? 'in the lit pane' : `the state lights ${lit}; the lamp is in ${lamped.join(', ') || 'none'}`
    }, when).toBe('in the lit pane');

    const lit = await litPane(page);

    await expectLamp(page, lit, scheme, when);

    return lit
}

test('at night the lamp is in the pane you are in and follows you from pane to pane', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await openHeld(page, 'neo-theme-mnemosyne-dark');
    await expect(page.locator('.middle-watch')).toHaveClass(/neo-theme-mnemosyne-dark/);

    // The desk opens in the record
    await expectLamp(page, 'record', 'dark', 'as it lands');

    for (const [name, enter] of [
        ['threads', enterPane.threads],
        ['record',  enterPane.record],
        ['watch',   enterPane.watch],
        ['kept',    enterPane.kept],

        // Keyboard focus enters a pane as a pointer does
        ['watch',   page => page.locator('.mw-watch .neo-timeline-bar[data-event-id="deck-2"]').focus()],
        ['record',  page => field(page, 'heldBy').focus()]
    ]) {
        await enter(page);
        await expectLamp(page, name, 'dark', `the ${name} pane entered`);

        // The ink under the lamp is dark, and the wall's heading is light
        for (const pane of Object.keys(paneSelectors)) {
            const ink = expect.poll(async () => (await readPanes(page))[pane].ink, `the ${name} pane entered: the lightness of the ${pane} heading`);

            await (pane === name ? ink.toBeLessThan(0.5) : ink.toBeGreaterThan(0.5))
        }
    }
});

for (const name of Object.keys(paneSelectors)) {
    test(`night to day to night by the button, with the ${name} pane lit, leaves no pane in the other scheme`, async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await openHeld(page, 'neo-theme-mnemosyne-dark');

        const desk = page.locator('.middle-watch');

        await expect(desk).toHaveClass(/neo-theme-mnemosyne-dark/);
        await enterPane[name](page);
        await expectLamp(page, name, 'dark', `night, the ${name} pane entered`);

        await page.getByRole('button', {name: 'Hand over the watch'}).click();
        await expect(desk).toHaveClass(/neo-theme-mnemosyne-light/);
        await expect(page.locator('.mw-clock')).toHaveText('04:00');
        await expectLamp(page, null, 'light', 'day');

        await page.getByRole('button', {name: 'Accept the handover'}).click();
        await expect(desk).toHaveClass(/neo-theme-mnemosyne-dark/);
        await expect(page.locator('.mw-clock')).toHaveText('03:12');
        await expectLampInTheLitPane(page, 'dark', 'night again')
    })
}

for (const name of Object.keys(paneSelectors)) {
    test(`night to day to night by the clock, with the ${name} pane lit, leaves no pane in the other scheme`, async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});

        // `runDesk()` with the visitor's entry between its two steps: the run takes a quarter of a second
        await openDesk(page, {held: true, minuteMs: 5});

        const desk = page.locator('.middle-watch');

        await expect(desk).toHaveClass(/neo-theme-mnemosyne-dark/);
        await enterPane[name](page);
        await expectLamp(page, name, 'dark', `night, the ${name} pane entered`);

        await page.locator('.mw-run').click();
        await expect(page.locator('.mw-run')).toHaveText('Hold');
        await expect(page.locator('.mw-clock')).toHaveText('04:00', {timeout: 15000});
        await expect(desk).toHaveClass(/neo-theme-mnemosyne-light/);
        await expectLamp(page, null, 'light', 'day');

        await page.getByRole('button', {name: 'Accept the handover'}).click();
        await expect(desk).toHaveClass(/neo-theme-mnemosyne-dark/);
        await expect(page.locator('.mw-clock')).toHaveText('03:12');
        await expectLampInTheLitPane(page, 'dark', 'night again')
    })
}

test('a theme with one scheme has no lamp, and entering a pane sets none', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await openHeld(page, 'neo-theme-cyberpunk');

    const desk = page.locator('.middle-watch');

    await expect(desk).toHaveClass(/neo-theme-cyberpunk/);

    const scheme = await desk.evaluate(node => getComputedStyle(node).colorScheme);

    await expectLamp(page, null, scheme, 'as it lands');
    await expect(page.locator('.mw-lamp')).toHaveCount(0);

    for (const name of Object.keys(paneSelectors)) {
        await enterPane[name](page);
        await expect(page.locator(paneSelectors[name]), `the ${name} pane entered`).toHaveClass(/mw-lit/);
        await expectLamp(page, null, scheme, `the ${name} pane entered`);
        await expect(page.locator('.mw-lamp')).toHaveCount(0)
    }
});

test('at the foot of the lamp\'s paper every text keeps a contrast of 4.5', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await openHeld(page, 'neo-theme-mnemosyne-dark');
    await expectLamp(page, 'record', 'dark');
    await expect(page.locator('.mw-record .mw-log .neo-list-item').first()).toBeVisible();

    // The next check's line is there while a check is still to come, as it is on the held record
    const always = ['.mw-record-title', '.mw-record-meta', '.mw-log-time', '.mw-log-text', '.mw-hint'],
          texts  = [...always, '.mw-log .mw-next'];

    // The paper is darkest at its foot: the theme's last colour stop. A probe in the pane reads it as the pane's text does
    const {paper, ratios} = await page.evaluate(([paneSelector, selectors]) => {
        const context = Object.assign(document.createElement('canvas'), {height: 1, width: 1}).getContext('2d', {willReadFrequently: true}),
              srgb    = colour => {
                  context.clearRect(0, 0, 1, 1);
                  context.fillStyle = colour;
                  context.fillRect(0, 0, 1, 1);

                  return [...context.getImageData(0, 0, 1, 1).data]
              },
              channel   = value => (value /= 255) <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
              luminance = ([red, green, blue]) => 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue),
              pane      = document.querySelector(paneSelector),
              probe     = document.createElement('div');

        probe.style.backgroundColor = 'color-mix(in oklch, var(--neo-color-background-surface-raised) 76%, var(--neo-color-border-accent))';
        pane.append(probe);

        const paper = srgb(getComputedStyle(probe).backgroundColor);

        // Removed in the same task: the desk never renders with it
        probe.remove();

        return {
            paper,
            ratios: Object.fromEntries(selectors.map(selector => [selector, [...pane.querySelectorAll(selector)].map(node => {
                const [red, green, blue, alpha] = srgb(getComputedStyle(node).color),
                      ink                       = [red, green, blue].map((value, index) => (value * alpha + paper[index] * (255 - alpha)) / 255),
                      [light, dark]             = [luminance(ink), luminance(paper)].sort((a, b) => b - a);

                return (light + 0.05) / (dark + 0.05)
            })]))
        }
    }, [paneSelectors.record, texts]);

    const lowest = Object.fromEntries(texts.filter(selector => ratios[selector].length).map(selector => [selector, Math.round(Math.min(...ratios[selector]) * 100) / 100]));

    test.info().annotations.push({type: 'contrast at the foot of the paper', description: `paper rgb(${paper.slice(0, 3)}): ${JSON.stringify(lowest)}`});

    for (const selector of always) {
        expect.soft(ratios[selector].length, `${selector} is in the pane`).toBeGreaterThan(0)
    }

    for (const [selector, ratio] of Object.entries(lowest)) {
        expect.soft(ratio, `${selector} against rgb(${paper.slice(0, 3)}), the paper at its foot`).toBeGreaterThanOrEqual(4.5)
    }
});

test('the lamp has a switch: put out, no pane is under it and entering a pane sets none; lit again, it is in the pane you are in', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await openHeld(page, 'neo-theme-mnemosyne-dark');

    const lamp = page.locator('.mw-lamp-switch');

    await expectLamp(page, 'record', 'dark', 'as it lands');
    await expect(lamp).toHaveText('Lamp');
    await expect(lamp).toHaveAttribute('aria-pressed', 'true');

    // Put out, the night is the wall alone and the pane you are in is lit still
    await lamp.click();
    await expect(lamp).toHaveAttribute('aria-pressed', 'false');
    await expectLamp(page, null, 'dark', 'the lamp put out');
    await expect(page.locator('.mw-pane.mw-lit')).toHaveClass(/mw-record/);

    for (const name of ['threads', 'watch', 'kept']) {
        await enterPane[name](page);
        await expect(page.locator(paneSelectors[name]), `the ${name} pane entered`).toHaveClass(/mw-lit/);
        await expectLamp(page, null, 'dark', `the lamp out, the ${name} pane entered`);
        await expect(page.locator('.mw-lamp')).toHaveCount(0)
    }

    await lamp.click();
    await expect(lamp).toHaveAttribute('aria-pressed', 'true');
    await expectLamp(page, 'kept', 'dark', 'the lamp lit again');

    await enterPane.record(page);
    await expectLamp(page, 'record', 'dark', 'lit again, the record pane entered')
});

test('the lamp\'s switch answers Enter and Space', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await openHeld(page, 'neo-theme-mnemosyne-dark');

    const lamp = page.locator('.mw-lamp-switch');

    await expectLamp(page, 'record', 'dark', 'as it lands');
    await lamp.focus();

    for (const [key, on] of [['Enter', false], ['Space', true], ['Space', false], ['Enter', true]]) {
        await page.keyboard.press(key);
        await expect(lamp, `${key} pressed`).toHaveAttribute('aria-pressed', String(on));
        await expectLamp(page, on ? 'record' : null, 'dark', `${key} pressed, the lamp ${on ? 'lit' : 'out'}`);
        await expect(lamp, `${key} pressed, the focus stays`).toBeFocused()
    }
});

test('by day and under a theme with one scheme the lamp has no switch', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await openHeld(page, 'neo-theme-mnemosyne-dark');

    const desk = page.locator('.middle-watch'),
          lamp = page.locator('.mw-lamp-switch');

    await expect(lamp).toBeVisible();

    await page.getByRole('button', {name: 'Hand over the watch'}).click();
    await expect(desk).toHaveClass(/neo-theme-mnemosyne-light/);
    await expect(page.locator('.mw-clock')).toHaveText('04:00');
    await expect(lamp).toBeHidden();

    await page.getByRole('button', {name: 'Accept the handover'}).click();
    await expect(desk).toHaveClass(/neo-theme-mnemosyne-dark/);
    await expect(lamp).toBeVisible();

    await openHeld(page, 'neo-theme-cyberpunk');
    await expect(desk).toHaveClass(/neo-theme-cyberpunk/);
    // The header is open: the Run button stands beside where the switch would
    await expect(page.locator('.mw-run')).toBeVisible();
    await expect(lamp).toBeHidden()
});
