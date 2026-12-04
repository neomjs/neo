import {expect, test} from '@playwright/test';

const route = '/examples/theme/daybook/index.html',
      today = new Date().toISOString().slice(0, 10);

// The page holds fifteen standing lines of 32px, with the search and the headers above them
test.use({viewport: {width: 1280, height: 1000}});

/** @summary The cells of one column, in the lines the page shows. The grid pools more rows and cells than it shows. */
const cells = (page, field) => page.locator(`.daybook-page .neo-grid-row:visible .neo-grid-cell[data-field="${field}"]:visible`);

/** @summary The cells in pencil that the page shows. A row the grid hides keeps the classes of its last line, so it is no count. */
const pencilled = page => page.locator('.daybook-page .neo-grid-row:visible .neo-is-modified:visible');

/** @summary A field of the slip by the name of the line value it takes. */
const slip = (page, name) => page.locator(`.daybook-slip :is(input, textarea)[name="${name}"]`);

/** @summary Beside a standing source's hash, and left of the grid's scrollbar: the hash is 84px wide from x 10 in the cell, and the scrollbar covers its last 16px. */
const besideHash = {x: 116, y: 16};

/** @summary Writes a line on the slip and pencils it in. */
async function pencil(page, entry, source) {
    await slip(page, 'entry').fill(entry);
    source && await slip(page, 'source').fill(source);
    await page.getByRole('button', {name: 'Pencil it in'}).click()
}

/**
 * @summary Edits a cell in place: a double-click opens the editor, Enter ends it. A standing source is a link, so a
 * click on its hash would leave the page: its cell is double-clicked beside the hash.
 */
async function edit(page, cell, text, position) {
    await cell.dblclick({position});
    await page.locator('.neo-grid-editor input').fill(text);
    await page.keyboard.press('Enter')
}

test('the page opens on its fifteen standing lines, ruled to the foot, and 28,920 commits stand behind them', async ({page}) => {
    await page.emulateMedia({colorScheme: 'light'});
    await page.goto(route);

    await expect(page.locator('.daybook')).toHaveClass(/neo-theme-clio-light/);
    await expect(page.locator('.daybook-head h1')).toHaveText('Daybook');
    await expect(page.locator('.daybook-rule')).toHaveText('Nothing is kept without a source.');
    await expect(page.locator('.daybook-lede')).toContainText('the Engine\'s own record, read from git');
    await expect(page.locator('.daybook-said')).toHaveText(new Intl.DateTimeFormat('en', {
        day: 'numeric', month: 'long', timeZone: 'UTC', weekday: 'long', year: 'numeric'
    }).format(new Date(today)));
    await expect(page.locator('.daybook-kept')).toHaveText(today);

    await expect(cells(page, 'no')).toHaveText(Array.from({length: 15}, (_, index) => String(index + 1).padStart(3, '0')));
    await expect(cells(page, 'entry').first()).toHaveText('Initial commit');
    await expect(cells(page, 'entry').last()).toHaveText('14.1.0');
    await expect(cells(page, 'commits').nth(1)).toHaveText('5191');
    await expect(cells(page, 'source').first().locator('a')).toHaveAttribute('href', 'https://github.com/neomjs/neo/commit/cf716f9861');
    await expect(cells(page, 'source').first().locator('a')).toHaveAttribute('target', '_blank');

    await expect(page.locator('.daybook-tally-kept')).toHaveText('15 lines kept');
    await expect(page.locator('.daybook-tally-pencil')).toHaveText('0 lines in pencil');
    await expect(page.locator('.daybook-sum')).toHaveText('28,920 commits stand behind these lines.');
    await expect(page.locator('.daybook-refusal')).toHaveCount(0);
    await expect(pencilled(page)).toHaveCount(0);

    // The rules below the last line are the theme's default border, from the example's one role default
    const view = page.locator('.daybook-page .neo-grid-view');

    expect(await view.evaluate(node => {
        const style = getComputedStyle(node);

        return [style.getPropertyValue('--neo-grid-empty-row-border-color'), style.getPropertyValue('--neo-color-border-default')]
    }).then(([rule, border]) => rule === border && rule.length > 0)).toBe(true);

    // The record is mono, the voice is sans
    expect(await page.locator('.daybook-head h1').evaluate(node => getComputedStyle(node).fontFamily)).toContain('Source Sans');
    expect(await cells(page, 'entry').first().evaluate(node => getComputedStyle(node).fontFamily)).toContain('Source Code');
    expect(await page.locator('.daybook-kept').evaluate(node => getComputedStyle(node).fontFamily)).toContain('Source Code')
});

test('a line pencilled in without a source stays in pencil, until its source is typed and Keep keeps it', async ({page}) => {
    await page.goto(route);

    await pencil(page, 'A line without a source');

    // The line stands on the next row, and every value in it is pencil
    await expect(cells(page, 'no').last()).toHaveText('016');
    await expect(cells(page, 'date').last()).toHaveText(today);
    await expect(cells(page, 'kind').last()).toHaveText('note');
    await expect(cells(page, 'entry').last()).toHaveText('A line without a source');
    await expect(cells(page, 'commits').last()).toHaveText('');
    await expect(pencilled(page)).toHaveCount(4);
    await expect(page.locator('.daybook-tally-kept')).toHaveText('15 lines kept');
    await expect(page.locator('.daybook-tally-pencil')).toHaveText('1 line in pencil');
    await expect(page.locator('.daybook-sum')).toHaveText('28,920 commits stand behind these lines.');
    await expect(slip(page, 'entry')).toHaveValue('');

    // Keep leaves it in pencil, says so, and opens the editor on its empty source
    await page.getByRole('button', {name: 'Keep'}).click();

    await expect(page.locator('.daybook-refusal')).toHaveText('1 line has no source and stays in pencil.');
    await expect(pencilled(page)).toHaveCount(4);
    await expect(page.locator('.daybook-tally-pencil')).toHaveText('1 line in pencil');
    await expect(page.locator('.neo-grid-editor input')).toBeFocused();

    await page.locator('.neo-grid-editor input').fill('a page I read');
    await page.keyboard.press('Enter');

    await expect(cells(page, 'source').last()).toHaveText('a page I read');
    await expect(cells(page, 'source').last()).toHaveClass(/neo-is-modified/);
    await expect(page.locator('.daybook-refusal')).toHaveCount(0);
    await expect(pencilled(page)).toHaveCount(5);

    await page.getByRole('button', {name: 'Keep'}).click();

    await expect(pencilled(page)).toHaveCount(0);
    await expect(page.locator('.daybook-tally-kept')).toHaveText('16 lines kept');
    await expect(page.locator('.daybook-tally-pencil')).toHaveText('0 lines in pencil');
    await expect(cells(page, 'source').last().locator('a')).toHaveCount(0)
});

test('Erase gives an edited line its kept value back, and takes a line that was never kept off the page', async ({page}) => {
    await page.goto(route);

    const second = cells(page, 'entry').nth(1);

    await edit(page, second, 'Second major, edited');

    await expect(second).toHaveText('Second major, edited');
    await expect(second).toHaveClass(/neo-is-modified/);

    await pencil(page, 'Never kept');

    await expect(cells(page, 'no')).toHaveCount(16);
    await expect(page.locator('.daybook-tally-pencil')).toHaveText('2 lines in pencil');

    await page.getByRole('button', {name: 'Erase'}).click();

    await expect(second).toHaveText('2.0.0');
    await expect(second).not.toHaveClass(/neo-is-modified/);
    await expect(cells(page, 'no')).toHaveCount(15);
    await expect(pencilled(page)).toHaveCount(0);
    await expect(page.locator('.daybook-tally-kept')).toHaveText('15 lines kept');
    await expect(page.locator('.daybook-tally-pencil')).toHaveText('0 lines in pencil');

    // What was kept stays kept: a kept line goes back to the values it was kept with, and stays on the page
    await pencil(page, 'Kept at last', 'a page I read');
    await page.getByRole('button', {name: 'Keep'}).click();

    const kept = cells(page, 'entry').last();

    await expect(page.locator('.daybook-tally-kept')).toHaveText('16 lines kept');

    await edit(page, kept, 'Kept at last, edited');
    await expect(kept).toHaveText('Kept at last, edited');
    await expect(kept).toHaveClass(/neo-is-modified/);

    await page.getByRole('button', {name: 'Erase'}).click();

    await expect(kept).toHaveText('Kept at last');
    await expect(cells(page, 'no')).toHaveCount(16);
    await expect(pencilled(page)).toHaveCount(0);
    await expect(page.locator('.daybook-tally-kept')).toHaveText('16 lines kept')
});

test('the voice changes every sentence, the headers, the buttons, the search and the number format, and no cell', async ({page}) => {
    await page.goto(route);

    const headers = page.locator('.daybook-page .neo-grid-header-button'),
          search  = page.locator('.daybook-page .neo-grid-search-toolbar input'),
          records = () => page.locator('.daybook-page .neo-grid-row:visible .neo-grid-cell:visible').allTextContents();

    await expect(headers).toHaveText(['No.', 'Date', 'Kind', 'Entry', 'Commits', 'Source']);
    await expect(search).toHaveAttribute('placeholder', 'Search records');
    await expect(page.getByRole('button', {name: 'English', exact: true})).toHaveAttribute('aria-pressed', 'true');
    await expect(cells(page, 'no')).toHaveCount(15);

    const before = await records();

    expect(before).toHaveLength(15 * 6);

    await page.getByRole('button', {name: 'Deutsch', exact: true}).click();

    await expect(page.locator('.daybook-head h1')).toHaveText('Journal');
    await expect(page.locator('.daybook-rule')).toHaveText('Ohne Quelle wird nichts festgehalten.');
    await expect(page.locator('.daybook-caption')).toHaveText(['gesagt', 'festgehalten', 'Stimme']);
    await expect(page.locator('.daybook-said')).toHaveText(new Intl.DateTimeFormat('de', {
        day: 'numeric', month: 'long', timeZone: 'UTC', weekday: 'long', year: 'numeric'
    }).format(new Date(today)));
    await expect(headers).toHaveText(['Nr.', 'Datum', 'Art', 'Eintrag', 'Commits', 'Quelle']);
    await expect(search).toHaveAttribute('placeholder', 'Datensätze suchen');
    await expect(page.getByRole('button', {name: 'Mit Bleistift eintragen'})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Radieren'})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Festhalten'})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Deutsch', exact: true})).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.daybook-slip h2')).toHaveText('Eine neue Zeile');
    await expect(page.locator('.daybook-hint')).toHaveText('Eine Zeile steht mit Bleistift da, bis sie festgehalten ist.');
    await expect(slip(page, 'source')).toHaveAttribute('placeholder', 'ein Link, ein Hash, eine Seite');
    await expect(page.locator('.daybook-tally-kept')).toHaveText('15 Zeilen festgehalten');
    await expect(page.locator('.daybook-tally-pencil')).toHaveText('0 Zeilen mit Bleistift');
    await expect(page.locator('.daybook-sum')).toHaveText('28.920 Commits stehen hinter diesen Zeilen.');

    // The record is kept, not said: every cell reads as it did
    expect(await records()).toEqual(before);

    // The refusal of an empty entry, and the sentence of a refused line, say themselves in the voice that is set
    await page.getByRole('button', {name: 'Mit Bleistift eintragen'}).click();
    await expect(page.locator('.daybook-slip .neo-textfield-error')).toHaveText('Eine Zeile braucht einen Eintrag.');

    await slip(page, 'entry').fill('Eine Zeile ohne Quelle');
    await page.getByRole('button', {name: 'Mit Bleistift eintragen'}).click();
    await page.getByRole('button', {name: 'Festhalten'}).click();

    await expect(page.locator('.daybook-refusal')).toHaveText('1 Zeile hat keine Quelle und bleibt Bleistift.');
    await expect(page.locator('.daybook-tally-pencil')).toHaveText('1 Zeile mit Bleistift');

    await page.getByRole('button', {name: 'English', exact: true}).click();

    await expect(page.locator('.daybook-head h1')).toHaveText('Daybook');
    await expect(headers).toHaveText(['No.', 'Date', 'Kind', 'Entry', 'Commits', 'Source']);
    await expect(search).toHaveAttribute('placeholder', 'Search records');
    await expect(page.locator('.daybook-refusal')).toHaveText('1 line has no source and stays in pencil.');
    await expect(page.locator('.daybook-sum')).toHaveText('28,920 commits stand behind these lines.')
});

test('the page can start in German', async ({page}) => {
    await page.goto(route + '?lang=de');

    await expect(page.locator('.daybook-head h1')).toHaveText('Journal');
    await expect(page.locator('.daybook-page .neo-grid-header-button')).toHaveText(['Nr.', 'Datum', 'Art', 'Eintrag', 'Commits', 'Quelle']);
    await expect(page.locator('.daybook-page .neo-grid-search-toolbar input')).toHaveAttribute('placeholder', 'Datensätze suchen');
    await expect(page.getByRole('button', {name: 'Festhalten'})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Deutsch', exact: true})).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.daybook-sum')).toHaveText('28.920 Commits stehen hinter diesen Zeilen.')
});

test('a third voice says only what it says differently, and German says the rest', async ({page}) => {
    await page.goto(route);

    await expect(cells(page, 'no')).toHaveCount(15);

    const records = () => page.locator('.daybook-page .neo-grid-row:visible .neo-grid-cell:visible').allTextContents(),
          before  = await records();

    await page.getByRole('button', {name: 'Denglisch', exact: true}).click();

    // Its own sentences, under a private-use language tag
    await expect(page.locator('.daybook')).toHaveAttribute('lang', 'de-x-clio');
    await expect(page.locator('.daybook-head h1')).toHaveText('Daybook');
    await expect(page.locator('.daybook-rule')).toHaveText('Ohne Source steht nichts fest.');
    await expect(page.locator('.daybook-slip h2')).toHaveText('Ein neuer Draft');
    await expect(page.locator('.daybook-tally-kept')).toHaveText('15 Zeilen stehen fest');
    await expect(page.locator('.daybook-tally-pencil')).toHaveText('0 Zeilen sind Draft');
    await expect(page.getByRole('button', {name: 'Denglisch', exact: true})).toHaveAttribute('aria-pressed', 'true');

    // German where it has none: the page's own catalog, the Engine's for the search, and German digits and dates
    await expect(page.locator('.daybook-page .neo-grid-header-button')).toHaveText(['Nr.', 'Datum', 'Art', 'Eintrag', 'Commits', 'Source']);
    await expect(page.locator('.daybook-caption')).toHaveText(['gesagt', 'festgehalten', 'Stimme']);
    await expect(page.getByRole('button', {name: 'Festhalten'})).toBeVisible();
    await expect(page.locator('.daybook-page .neo-grid-search-toolbar input')).toHaveAttribute('placeholder', 'Datensätze suchen');
    await expect(page.locator('.daybook-sum')).toHaveText('28.920 Commits stehen hinter diesen Zeilen.');
    await expect(page.locator('.daybook-said')).toHaveText(new Intl.DateTimeFormat('de', {
        day: 'numeric', month: 'long', timeZone: 'UTC', weekday: 'long', year: 'numeric'
    }).format(new Date(today)));

    expect(await records()).toEqual(before);

    // A refused line says so in this voice
    await slip(page, 'entry').fill('Eine Zeile ohne Source');
    await page.getByRole('button', {name: 'Als Draft eintragen'}).click();
    await page.getByRole('button', {name: 'Festhalten'}).click();

    await expect(page.locator('.daybook-refusal')).toHaveText('1 Zeile hat keine Source und bleibt Draft.');
    await expect(page.locator('.daybook-tally-pencil')).toHaveText('1 Zeile ist Draft')
});

test('a scheme switch keeps a draft on the slip and a pencilled cell', async ({page}) => {
    await page.emulateMedia({colorScheme: 'light', reducedMotion: 'reduce'});
    await page.goto(route);

    const view  = page.locator('.daybook'),
          third = cells(page, 'entry').nth(2);

    await expect(view).toHaveClass(/neo-theme-clio-light/);

    await slip(page, 'entry').fill('A draft that stays');
    await slip(page, 'source').fill('a source that stays');
    await edit(page, third, 'Third major, pencilled');

    await expect(third).toHaveClass(/neo-is-modified/);

    await page.getByRole('button', {name: /^Theme: /}).click();
    await page.getByRole('menuitemradio', {name: 'In Order Dark'}).click();

    await expect(view).toHaveClass(/neo-theme-clio-dark/);
    await expect(slip(page, 'entry')).toHaveValue('A draft that stays');
    await expect(slip(page, 'source')).toHaveValue('a source that stays');
    await expect(third).toHaveText('Third major, pencilled');
    await expect(third).toHaveClass(/neo-is-modified/);
    await expect(page.locator('.daybook-tally-pencil')).toHaveText('1 line in pencil')
});

test('at phone width the slip sits under the page, and the page does not overflow', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(route);

    const grid = await page.locator('.daybook-page').boundingBox(),
          form = await page.locator('.daybook-slip').boundingBox();

    expect(form.y).toBeGreaterThanOrEqual(grid.y + grid.height - 1);
    expect(Math.abs(form.x - grid.x)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

    // Wide, the slip is beside the page, and as wide as its sheet
    await page.setViewportSize({width: 1280, height: 1000});

    await expect.poll(async () => (await page.locator('.daybook-slip').boundingBox()).x).toBeGreaterThan((await page.locator('.daybook-page').boundingBox()).x + 600);
    expect((await page.locator('.daybook-slip').boundingBox()).width).toBe(320)
});

test('what a visitor types is shown as text and never as markup', async ({page}) => {
    await page.goto(route);

    await pencil(page, '<b>x</b>', '<i>y</i>');

    await expect(cells(page, 'entry').last()).toHaveText('<b>x</b>');
    await expect(cells(page, 'source').last()).toHaveText('<i>y</i>');
    await expect(page.locator('.daybook-page .neo-grid-cell').locator('b, i')).toHaveCount(0);
    await expect(cells(page, 'source').last().locator('a')).toHaveCount(0);

    await edit(page, cells(page, 'entry').nth(3), '<u>z</u>');

    await expect(cells(page, 'entry').nth(3)).toHaveText('<u>z</u>');
    await expect(page.locator('.daybook-page .neo-grid-cell u')).toHaveCount(0);

    // A standing source a visitor edited is the visitor's text now, and no link
    await edit(page, cells(page, 'source').nth(3), 'a page of mine', besideHash);

    await expect(cells(page, 'source').nth(3)).toHaveText('a page of mine');
    await expect(cells(page, 'source').nth(3).locator('a')).toHaveCount(0)
});
