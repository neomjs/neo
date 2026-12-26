import {expect, test} from '@playwright/test';

const app = scheme => `/examples/theme/seedLibrary/index.html?theme=neo-theme-vega-${scheme}`;

/**
 * @summary Lists the visible elements whose computed colours carry hue: chroma 0.02 or more in OKLCH.
 * Colours arrive as `rgb()`, `oklch()`, `oklab()` or `color(srgb …)`; a transparent one is skipped.
 * @param {import('@playwright/test').Page} page
 * @param {String} [exclude] A selector whose subtree is not counted
 * @returns {Promise<String[]>} One line per hued colour: the element, the property and the value
 */
async function huedElements(page, exclude) {
    // A mended field's edge eases from danger to ink over the theme's state duration: read colours at rest, not mid-way
    await page.evaluate(() => Promise.all(document.getAnimations()
        .filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map(animation => animation.finished.catch(() => null))));

    return page.evaluate(exclude => {
        const props         = ['color', 'backgroundColor', 'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor', 'textDecorationColor'],
              linear        = c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
              chromaOfSrgb  = (r, g, b) => {
                  [r, g, b] = [r, g, b].map(linear);

                  const l  = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
                        m  = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
                        s  = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b),
                        a  = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
                        b2 = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;

                  return Math.hypot(a, b2)
              },
              chroma = value => {
                  const numbers = value.match(/-?[\d.]+(e-?\d+)?%?/g)?.map(n => n.endsWith('%') ? parseFloat(n) / 100 : parseFloat(n)) || [];

                  if (value === 'transparent' || /\/\s*0(\.0+)?\)$/.test(value) || (value.startsWith('rgba') && numbers[3] === 0)) return 0;
                  if (value.startsWith('oklch')) return numbers[1];
                  if (value.startsWith('oklab')) return Math.hypot(numbers[1], numbers[2]);
                  if (value.startsWith('color(srgb')) return chromaOfSrgb(numbers[0], numbers[1], numbers[2]);
                  if (value.startsWith('rgb')) return chromaOfSrgb(numbers[0] / 255, numbers[1] / 255, numbers[2] / 255);

                  return 0
              },
              root  = document.querySelector('.seed-library'),
              hued  = [];

        [root, ...root.querySelectorAll('*'), ...document.querySelectorAll('.neo-toast, .neo-toast *')].forEach(element => {
            if (exclude && element.closest(exclude)) return;
            if (!element.getClientRects().length || getComputedStyle(element).visibility === 'hidden') return;

            const style = getComputedStyle(element);

            props.forEach(prop => {
                if (chroma(style[prop]) >= 0.02) {
                    hued.push(`${element.tagName.toLowerCase()}.${[...element.classList].join('.')} ${prop} ${style[prop]}`)
                }
            })
        });

        return hued
    }, exclude)
}

/**
 * @summary Resolves a theme role to its computed colour, the way the page's own elements would.
 * @param {import('@playwright/test').Page} page
 * @param {String} role A custom property, e.g. `--neo-color-text-danger`
 * @returns {Promise<String>}
 */
async function roleColour(page, role) {
    return page.evaluate(role => {
        const probe = document.createElement('span');

        probe.style.color = `var(${role})`;
        document.querySelector('.seed-library').appendChild(probe);

        const colour = getComputedStyle(probe).color;

        probe.remove();
        return colour
    }, role)
}

/**
 * @summary The names of the slip's fields that show an error.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String[]>}
 */
async function failingFields(page) {
    return page.locator('.seed-library-slip .neo-textfield.neo-invalid input').evaluateAll(inputs => inputs.map(input => input.name))
}

/**
 * @summary The ledger's cracks, in DOM order: the locked Variety column's region first, then the scrolling columns.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String[]>} One line per crack: its field and the value it shows
 */
async function cracks(page) {
    return page.locator('.seed-library-ledger .seed-library-cracked').evaluateAll(cells => cells.map(cell => `${cell.dataset.field} ${cell.textContent}`))
}

/**
 * @summary Every row element one ledger record renders. Variety and Status are locked columns, so a record is a row
 * per region; the lead row (the ARIA row that owns the others) is found by its text.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} lead The record's ARIA row
 * @returns {Promise<import('@playwright/test').Locator>}
 */
async function ledgerRecord(page, lead) {
    const id = await lead.getAttribute('data-record-id');

    return page.locator(`.seed-library-ledger .neo-grid-row[data-record-id="${id}"]`)
}

/**
 * @summary The ancestor that cuts an element off below: one that clips its overflow, or the first scroll container
 * whose range cannot reach the element's bottom.
 * @param {import('@playwright/test').Locator} locator
 * @returns {Promise<String|null>} The cutting ancestor's class name, `null` when the element can be shown whole
 */
async function cutOffBy(locator) {
    return locator.evaluate(el => {
        const {bottom} = el.getBoundingClientRect();

        for (let node = el.parentElement; node; node = node.parentElement) {
            const overflow = getComputedStyle(node).overflowY,
                  box      = node.getBoundingClientRect();

            if (overflow === 'auto' || overflow === 'scroll') {
                return node.scrollHeight - node.scrollTop - node.clientHeight >= bottom - box.bottom - 1 ? null : node.className
            }

            if (overflow !== 'visible' && bottom > box.bottom + .5) {
                return node.className
            }
        }

        return null
    })
}

/**
 * @summary Where each of the slip's controls stands: its name and its box, rounded to whole pixels.
 * @param {import('@playwright/test').Locator} slip
 * @returns {Promise<Array[]>}
 */
async function controlBoxes(slip) {
    return slip.locator('input, button').evaluateAll(nodes => nodes.map(node => {
        const {height, width, x, y} = node.getBoundingClientRect();

        return [node.name || node.textContent.trim(), Math.round(x), Math.round(y), Math.round(width), Math.round(height)]
    }))
}

for (const [scheme, other] of [['light', 'dark'], ['dark', 'light']]) {
    test(`${scheme}: at rest only the cracks have hue, a mend turns them into seams and the deposit lands as the only green`, async ({page}) => {
        const pageErrors = [];
        page.on('pageerror', error => pageErrors.push(error.message));
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(app(scheme));

        const library = page.locator('.seed-library'),
              note    = page.locator('.seed-library-slip-note'),
              count   = note.locator('.seed-library-slip-count'),
              listed  = note.locator('li'),
              tally   = page.locator('.seed-library-tally'),
              title   = page.locator('.seed-library-slip-title'),
              deposit = page.getByRole('button', {name: 'Deposit', exact: true}),
              field   = name => page.getByRole('textbox', {name, exact: true}),
              errorOf = name => page.locator('.seed-library-slip .neo-textfield').filter({has: page.locator(`input[name="${name}"]`)}).locator('.neo-textfield-error');

        await expect(library).toHaveClass(new RegExp(`neo-theme-vega-${scheme}`));
        await expect(tally).toHaveText('36 deposits on the shelves. Three slips came back to be mended.');
        // A roomy window carries the instruction after the colour key
        await expect(page.locator('.seed-library-rule-act')).toHaveText(' Mend the slips that came back, then deposit them.');
        await expect(page.locator('.seed-library-rule-act')).toBeVisible();
        await expect(page.getByRole('gridcell', {name: 'Lazy Housewife'})).toBeVisible();

        // Rule 1: at rest, only the cracks carry hue. A returned slip is found by its weight, and each value it carries
        // broken shows a crack in the danger role; a blank one names itself. The theme's sheets load after the first
        // paint: read the page once they all have
        await page.waitForLoadState('networkidle');
        await expect.poll(() => cracks(page)).toEqual(['variety ', 'drawer B-4', 'germination 112', 'harvested 2205', 'packets 0', 'germination -5']);
        expect(await huedElements(page, '.seed-library-cracked')).toEqual([]);
        await expect(page.locator('.seed-library-cracked').first()).toHaveCSS('text-decoration-color', await roleColour(page, '--neo-color-border-danger'));
        expect(await page.locator('.seed-library-cracked').first().evaluate(cell => getComputedStyle(cell, '::after').content)).toBe('"blank"');
        await expect(page.locator('.seed-library-returned')).toHaveText(['Returned', 'Returned', 'Returned']);
        await expect(page.locator('.seed-library-returned').first()).toHaveCSS('font-weight', '600');

        // Opening a returned slip shows exactly its failing fields, and the note under the actions says how to mend
        // them, in the danger role. Each field keeps its sentence in the page without showing it
        await page.getByRole('gridcell', {name: 'Lazy Housewife'}).click();
        await expect(title).toHaveText('Returned: Lazy Housewife');
        await expect.poll(() => failingFields(page)).toEqual(['germination', 'drawer']);
        await expect(listed).toHaveText([
            'Germination How many of 100 seeds sprouted: 0 to 100.',
            'Drawer A letter A to F, a dash, two digits: B-04.'
        ]);
        await expect(listed.first()).toHaveCSS('color', await roleColour(page, '--neo-color-text-danger'));
        await expect(errorOf('germination')).toHaveText('How many of 100 seeds sprouted: 0 to 100.');
        expect(await errorOf('germination').evaluate(node => node.getBoundingClientRect().width)).toBeLessThanOrEqual(1);

        // A deposit that still fails lands nothing, names the count and focuses the first failing field
        await deposit.click();
        await expect(count).toHaveText('Two fields still need mending.');
        await expect(field('Germination')).toBeFocused();

        const housewife = await ledgerRecord(page, page.getByRole('row').filter({hasText: 'Lazy Housewife'}));

        await expect(housewife.filter({hasText: 'Returned'})).toHaveCount(1);

        // Mending clears each error and the note counts down; the other fields keep what they hold
        await field('Germination').fill('92');
        await expect(count).toHaveText('One field still needs mending.');
        await expect(listed).toHaveText(['Drawer A letter A to F, a dash, two digits: B-04.']);
        // The example the note shows mends its field when written back exactly as shown
        await field('Drawer').fill(await listed.locator('.seed-library-slip-example').textContent());
        await expect(note).toHaveText('');
        await expect.poll(() => failingFields(page)).toEqual([]);
        await expect(field('Variety')).toHaveValue('Lazy Housewife');
        await expect(field('Packets')).toHaveValue('12');

        // Rule 3: the landing. Status changes under the grid's change mark and reads in the success role; a toast confirms
        await deposit.click();
        // The mark lives for AnimatedChange's markDuration (1000ms), so it is read first
        await expect(housewife.locator('.neo-grid-cell.neo-animated')).toHaveText('Deposited');

        const landed  = page.locator('.seed-library-landed'),
              success = await roleColour(page, '--neo-color-text-success'),
              toast   = page.locator('.neo-toast');

        await expect(landed).toHaveText('Deposited');
        await expect(landed).toHaveCSS('color', success);
        await expect(toast).toHaveText('Lazy Housewife, 12 packets, is in drawer B-04.');
        await expect(toast).toHaveClass(/neo-toast-success/);
        await expect(toast).toHaveCSS('color', success);

        // Rule 2 stays in the record: each crack the slip mended becomes a seam in the repaired role, the other slips
        // keep their cracks, and nothing else gains hue
        const seams = housewife.locator('.seed-library-mended');

        await expect(seams).toHaveText(['B-04', '92']);
        await expect(seams.first()).toHaveCSS('text-decoration-color', await roleColour(page, '--neo-color-border-repaired'));
        expect(await cracks(page)).toEqual(['variety ', 'harvested 2205', 'packets 0', 'germination -5']);
        expect(await huedElements(page, '.neo-toast, .seed-library-cracked, .seed-library-landed, .seed-library-mended')).toEqual([]);
        await expect(housewife.filter({hasText: 'B-04'})).toHaveCount(1);
        await expect(tally).toHaveText('37 deposits on the shelves. Two slips came back to be mended.');
        await expect(title).toHaveText('A new slip');
        await expect(toast).toHaveCount(0, {timeout: 6000});

        // The green arrives once: the next act returns the landed row to ink
        await page.getByRole('button', {name: 'Next returned slip'}).click();
        await expect(title).toHaveText('Returned: Boston Marrow');
        await expect(landed).toHaveCount(0);
        await expect(seams).toHaveText(['B-04', '92']);

        // A scheme switch mid-repair keeps the slip's values and its errors
        await expect.poll(() => failingFields(page)).toEqual(['harvested', 'packets']);
        await field('Packets').fill('3');
        await expect.poll(() => failingFields(page)).toEqual(['harvested']);
        await page.getByRole('button', {name: `Switch to Seam and Sprig ${other === 'dark' ? 'Dark' : 'Light'}`, exact: true}).click();
        await expect(library).toHaveClass(new RegExp(`neo-theme-vega-${other}`));
        await expect(seams).toHaveText(['B-04', '92']);
        await expect(field('Packets')).toHaveValue('3');
        await expect(field('Harvested')).toHaveValue('2205');
        expect(await failingFields(page)).toEqual(['harvested']);
        await expect(errorOf('harvested')).toHaveText('A harvest year from 2000 to this year.');

        expect(pageErrors).toEqual([])
    })
}

test('a new slip validates as it is filled and lands at the top of the ledger', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(app('light'));

    const field = name => page.getByRole('textbox', {name, exact: true});

    await expect(page.locator('.seed-library-slip-title')).toHaveText('A new slip');
    expect(await failingFields(page)).toEqual([]);
    // Every field but From is required, and From says so
    await expect(field('From (Optional)')).toBeVisible();

    await field('Variety').fill('Sungold');
    await field('Kind').fill('Tomato');
    await field('Harvested').fill('2025');
    await field('Germination').fill('140');
    await expect.poll(() => failingFields(page)).toEqual(['germination']);
    await field('Germination').fill('89');
    await field('Packets').fill('1');
    await field('Drawer').fill('A-08');
    // A visitor deposits once the slip holds: the mend reaches the App Worker before the click does
    await expect.poll(() => failingFields(page)).toEqual([]);
    await page.getByRole('button', {name: 'Deposit', exact: true}).click();

    await expect(page.locator('.neo-toast')).toHaveText('Sungold, 1 packet, is in drawer A-08.');
    await expect(page.getByRole('row').nth(1)).toContainText('Sungold');
    // The reset to a new slip after the deposit leaves the landing visible. Its Germination was mended on the slip,
    // but no wrong value ever reached the ledger, so the record keeps no seam
    const sungold = await ledgerRecord(page, page.getByRole('row').nth(1));

    await expect(sungold.locator('.seed-library-landed')).toHaveText('Deposited');
    await expect(sungold.locator('.seed-library-mended')).toHaveCount(0);
    await expect(page.locator('.seed-library-tally')).toHaveText('37 deposits on the shelves. Three slips came back to be mended.');

    // Writing the next slip is the visitor's next act: the landed row returns to ink
    await field('Variety').fill('Buttercup');
    await expect(page.locator('.seed-library-landed')).toHaveCount(0)
});

test('choosing a deposited line is an act, so the latest landing returns to ink', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(app('dark'));

    const field  = name => page.getByRole('textbox', {name, exact: true}),
          landed = page.locator('.seed-library-landed');

    await page.getByRole('button', {name: 'Next returned slip'}).click();
    await expect(page.locator('.seed-library-slip-title')).toHaveText('Returned: Lazy Housewife');
    await expect.poll(() => failingFields(page)).toEqual(['germination', 'drawer']);
    await field('Germination').fill('92');
    await field('Drawer').fill('B-04');
    await expect.poll(() => failingFields(page)).toEqual([]);
    await page.getByRole('button', {name: 'Deposit', exact: true}).click();
    await expect(landed).toHaveText('Deposited');

    await page.getByRole('gridcell', {name: 'Brandywine'}).click();
    await expect(landed).toHaveCount(0);
    await expect(page.locator('.seed-library-slip-title')).toHaveText('A new slip')
});

test('"New slip" lets go of a chosen line in all three of its region rows', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(app('light'));

    const chosen = page.locator('.seed-library-ledger .neo-grid-row.neo-selected');

    await page.getByRole('gridcell', {name: 'Black Krim'}).click();
    await expect(chosen).toHaveCount(3);

    await page.getByRole('button', {name: 'New slip'}).click();
    await expect(chosen).toHaveCount(0)
});

test('every mend keeps its seam in the ledger, and the last returned slip lands the tally', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(app('dark'));

    const field   = name => page.getByRole('textbox', {name, exact: true}),
          deposit = page.getByRole('button', {name: 'Deposit', exact: true}),
          seams   = page.locator('.seed-library-mended'),
          tally   = page.locator('.seed-library-tally'),
          title   = page.locator('.seed-library-slip-title'),
          mended  = async () => (await seams.allTextContents()).sort();

    for (const [slip, mend] of [
        ['Lazy Housewife',           {Germination: '92', Drawer: 'B-04'}],
        ['Boston Marrow',            {Harvested: '2025', Packets: '4'}],
        ['a slip without a variety', {Variety: 'Green Zebra', Germination: '74'}]
    ]) {
        await page.getByRole('button', {name: 'Next returned slip'}).click();
        await expect(title).toHaveText(`Returned: ${slip}`);
        await expect.poll(() => failingFields(page)).toEqual(Object.keys(mend).map(name => name.toLowerCase()));

        for (const [name, value] of Object.entries(mend)) {
            await field(name).fill(value)
        }

        await expect.poll(() => failingFields(page)).toEqual([]);
        await deposit.click();
        await expect(title).toHaveText('A new slip')
    }

    // Six values came back wrong in three records; each crack became a seam, and no other cell has one
    await expect.poll(mended).toEqual(['2025', '4', '74', '92', 'B-04', 'Green Zebra']);
    await expect(page.locator('.seed-library-cracked')).toHaveCount(0);

    // A seam says what it mended; a cell without one says nothing
    const label = page.locator('.neo-tooltip:visible');

    await seams.filter({hasText: /^92$/}).hover();
    await expect(label).toHaveText('Mended: Germination came back as 112.');
    await seams.filter({hasText: 'Green Zebra'}).hover();
    await expect(label).toHaveText('Mended: Variety came back blank.');
    await page.getByRole('gridcell', {name: 'Brandywine'}).hover();
    await expect(label).toHaveCount(0);

    // Nothing is left to open, so the button for it is gone rather than greyed, and the rule drops its instruction
    await expect(page.getByRole('button', {name: 'Next returned slip'})).toBeHidden();
    await expect(page.locator('.seed-library-rule-act')).toBeHidden();

    // The last returned slip to land lands the morning's work: the tally reads in the success role with it
    await expect(tally).toHaveText('Every slip is mended and on the shelves: 39 deposits.');
    await expect(tally).toHaveClass(/seed-library-landed/);
    await expect(tally).toHaveCSS('color', await roleColour(page, '--neo-color-text-success'));

    // A scheme switch is a change of view, not an act: the landing reads in the other scheme too
    await page.getByRole('button', {name: 'Switch to Seam and Sprig Light', exact: true}).click();
    await expect(page.locator('.seed-library')).toHaveClass(/neo-theme-vega-light/);
    await expect(tally).toHaveClass(/seed-library-landed/);
    await expect(tally).toHaveCSS('color', await roleColour(page, '--neo-color-text-success'));
    await expect(page.locator('.seed-library-ledger .seed-library-landed')).toHaveText('Deposited');

    // The next act returns the tally to ink; the seams are the record's and stay
    await page.getByRole('gridcell', {name: 'Brandywine'}).click();
    await expect(tally).not.toHaveClass(/seed-library-landed/);
    await expect(tally).toHaveCSS('color', await roleColour(page, '--neo-color-text-muted'));
    expect(await mended()).toEqual(['2025', '4', '74', '92', 'B-04', 'Green Zebra']);

    // A scroll to the ledger's end recycles the mended rows; scrolled back, they render their seams again
    await page.getByRole('gridcell', {name: 'Brandywine'}).hover();
    await page.mouse.wheel(0, 3000);
    await expect(page.getByRole('gridcell', {name: 'Lazy Housewife'})).toHaveCount(0);
    await page.mouse.wheel(0, -3000);
    await expect(page.getByRole('gridcell', {name: 'Lazy Housewife'})).toBeVisible();
    await expect.poll(mended).toEqual(['2025', '4', '74', '92', 'B-04', 'Green Zebra']);

    // A new slip refused and mended before its deposit lands without a seam, and leaves the tally in ink
    await page.getByRole('button', {name: 'New slip'}).click();
    await field('Variety').fill('Moon and Stars');
    await field('Kind').fill('Melon');
    await field('Harvested').fill('2025');
    await field('Germination').fill('88');
    await field('Packets').fill('3');
    await field('Drawer').fill('E-1');
    await deposit.click();
    await expect(page.locator('.seed-library-slip-count')).toHaveText('One field still needs mending.');
    await expect(page.locator('.seed-library-slip-note li')).toHaveText(['Drawer A letter A to F, a dash, two digits: B-04.']);
    await field('Drawer').fill('E-01');
    await expect.poll(() => failingFields(page)).toEqual([]);
    await deposit.click();

    await expect(page.getByRole('row').nth(1)).toContainText('Moon and Stars');
    await expect((await ledgerRecord(page, page.getByRole('row').nth(1))).locator('.seed-library-mended')).toHaveCount(0);
    await expect(tally).toHaveText('Every slip is mended and on the shelves: 40 deposits.');
    await expect(tally).not.toHaveClass(/seed-library-landed/);
    expect(await mended()).toEqual(['2025', '4', '74', '92', 'B-04', 'Green Zebra'])
});

test('the tally, the instruction and the button follow the ledger, whoever changes it', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(app('light'));

    const next  = page.getByRole('button', {name: 'Next returned slip'}),
          act   = page.locator('.seed-library-rule-act'),
          tally = page.locator('.seed-library-tally');

    await expect(next).toBeVisible();
    await expect.poll(() => page.workers().some(worker => worker.url().includes('/worker/App'))).toBe(true);

    // The ledger changes in the App Worker, outside every act of the page's controller
    const appWorker  = page.workers().find(worker => worker.url().includes('/worker/App')),
          ledgerId   = await page.locator('.seed-library-ledger').getAttribute('id'),
          setRecords = (ids, data) => appWorker.evaluate(([ledgerId, ids, data]) => {
              const {store} = Neo.getComponent(ledgerId);

              ids.forEach(id => store.get(id).set(data))
          }, [ledgerId, ids, data]);

    await expect.poll(() => cracks(page)).toHaveLength(6);

    // A crack follows its record, whoever writes it: a corrected value loses its crack at rest
    await setRecords([1], {germination: 72});
    await expect.poll(() => cracks(page)).toEqual(['variety ', 'drawer B-4', 'harvested 2205', 'packets 0', 'germination -5']);

    await setRecords([1, 2, 3], {status: 'Deposited'});
    await expect(tally).toHaveText('Every slip is mended and on the shelves: 39 deposits.');
    await expect(next).toBeHidden();
    await expect(act).toBeHidden();
    // A crack belongs to a slip that waits for its mend
    expect(await cracks(page)).toEqual([]);

    // A slip that returns by any path shows its cracks at rest, before anyone opens it
    await setRecords([4], {germination: 140, status: 'Returned'});
    await expect(tally).toHaveText('38 deposits on the shelves. One slip came back to be mended.');
    await expect(next).toBeVisible();
    await expect(act).toBeVisible();
    await expect.poll(() => cracks(page)).toEqual(['germination 140'])
});

test.describe('at the cover camera\'s 960 × 540', () => {
    test.use({viewport: {width: 960, height: 540}});

    for (const scheme of ['light', 'dark']) {
        test(`${scheme}: Variety and Status stay in the ledger and the slip's actions stay above the fold`, async ({page}) => {
            await page.goto(app(scheme));

            const ledger = page.locator('.seed-library-ledger'),
                  header = name => ledger.locator('.neo-grid-header-button').filter({hasText: new RegExp(`^${name}$`)});

            await expect(header('Status')).toBeVisible();
            const box = await ledger.boundingBox();

            for (const name of ['Variety', 'Status']) {
                const {x, width} = await header(name).boundingBox();
                expect(x >= box.x - 1 && x + width <= box.x + box.width + 1, `${name} inside the ledger`).toBe(true)
            }

            // The short window drops the instruction, so the colour key holds one line
            await expect(page.locator('.seed-library-rule-act')).toBeHidden();

            const actions = await page.locator('.seed-library-slip-actions').boundingBox();
            expect(actions.y + actions.height).toBeLessThanOrEqual(540)
        })
    }
});

// A refusal reads under the actions, so it moves no control above them. A slip with every error showing outgrows the
// desk: it runs past it and the page scrolls to it
for (const scheme of ['light', 'dark']) {
    for (const [width, height] of [[1440, 900], [960, 540]]) {
        test(`${scheme} at ${width} × ${height}: a refused deposit moves no control, reads every error whole and is never cut off`, async ({page}) => {
            await page.setViewportSize({width, height});
            await page.goto(app(scheme));

            const slip   = page.locator('.seed-library-slip'),
                  listed = slip.locator('.seed-library-slip-note li');

            await page.waitForLoadState('networkidle');
            const before = await controlBoxes(slip);

            await slip.getByRole('button', {name: 'Deposit', exact: true}).click();
            await expect.poll(() => failingFields(page)).toHaveLength(6);
            await expect(listed).toHaveText([
                'Variety Name the variety.',
                'Kind Name the kind.',
                'Harvested A harvest year from 2000 to this year.',
                'Germination How many of 100 seeds sprouted: 0 to 100.',
                'Packets At least one packet.',
                'Drawer A letter A to F, a dash, two digits: B-04.'
            ]);
            expect(await controlBoxes(slip)).toEqual(before);

            // Whole: no line overflows, none reads smaller than a field's label, and the drawer's example keeps to
            // one line
            const labelSize = await slip.locator('.neo-textfield-label').first().evaluate(node => parseFloat(getComputedStyle(node).fontSize));

            for (const line of await listed.all()) {
                expect(await line.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
                expect(await line.evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(labelSize)
            }

            // Each example (the text after its sentence's colon) keeps to one line
            for (const example of await slip.locator('.seed-library-slip-example').all()) {
                expect(await example.evaluate(node => node.getClientRects().length)).toBe(1)
            }

            expect(await cutOffBy(slip)).toBeNull()
        })
    }
}

for (const width of [390, 320]) {
    test(`at ${width}px the ledger drops its locks and scrolls whole, so a middle column reads in view`, async ({page}) => {
        await page.setViewportSize({width, height: 844});
        await page.goto(app('light'));

        const ledger = page.locator('.seed-library-ledger'),
              header = ledger.locator('.neo-grid-header-button').filter({hasText: /^Germination$/}),
              inside = async target => {
                  const outer = await ledger.boundingBox(), box = await target.boundingBox();
                  return box !== null && box.x >= outer.x - 1 && box.x + box.width <= outer.x + outer.width + 1
              };

        await expect(header).toBeAttached();
        await expect(ledger.locator('.neo-locked-start, .neo-locked-end')).toHaveCount(0);

        // Scroll the ledger's own horizontal scrollbar until Germination starts at its left edge
        const offset = await header.evaluate(el => el.offsetLeft);
        await ledger.locator('.neo-grid-horizontal-scrollbar').evaluate((bar, left) => {bar.scrollLeft = left}, offset);

        await expect.poll(() => inside(header)).toBe(true);
        await expect.poll(() => inside(ledger.getByRole('gridcell', {name: '112', exact: true}))).toBe(true)
    })
}

test.describe('at phone width', () => {
    test.use({hasTouch: true, viewport: {width: 390, height: 844}});

    test('the slip stands above the ledger and every act works by touch', async ({page}) => {
        await page.goto(app('light'));

        const slip   = page.locator('.seed-library-slip'),
              ledger = page.locator('.seed-library-ledger'),
              field  = name => page.getByRole('textbox', {name, exact: true});

        await expect(slip).toBeVisible();
        expect((await slip.boundingBox()).y).toBeLessThan((await ledger.boundingBox()).y);
        expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);

        await page.getByRole('button', {name: 'Next returned slip'}).tap();
        await expect(page.locator('.seed-library-slip-title')).toHaveText('Returned: Lazy Housewife');
        await expect.poll(() => failingFields(page)).toEqual(['germination', 'drawer']);
        await field('Germination').tap();
        await field('Germination').fill('92');
        await field('Drawer').tap();
        await field('Drawer').fill('B-04');
        await expect.poll(() => failingFields(page)).toEqual([]);
        await page.getByRole('button', {name: 'Deposit', exact: true}).tap();

        await expect(page.locator('.neo-toast')).toHaveText('Lazy Housewife, 12 packets, is in drawer B-04.');
        await expect(page.locator('.seed-library-tally')).toHaveText('37 deposits on the shelves. Two slips came back to be mended.')
    })
});
