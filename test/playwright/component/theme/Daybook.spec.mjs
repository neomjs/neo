import {expect, test} from '@playwright/test';

const route = '/examples/theme/daybook/index.html',
      today = new Date().toISOString().slice(0, 10);

// The sheet holds seventeen lines of 32px at opening and one ruled line below them, between its head and its foot: a
// window of this height shows them all, and the lines a test pencils in
test.use({viewport: {width: 1440, height: 1400}});

/** @summary The cells of one column, in the lines the page shows. The grid pools more rows and cells than it shows. */
const cells = (page, field) => page.locator(`.daybook-page .neo-grid-row:visible .neo-grid-cell[data-field="${field}"]:visible`);

/** @summary The row of one line, by its number. */
const line = (page, no) => page.locator('.daybook-page .neo-grid-row:visible', {has: page.locator('.neo-grid-cell[data-field="no"]', {hasText: no})});

/** @summary One cell of one line, by the line's number and the cell's field. */
const cell = (page, no, field) => line(page, no).locator(`.neo-grid-cell[data-field="${field}"]`);

/** @summary The cells in pencil that the page shows. A row the grid hides keeps the classes of its last line, so it is no count. */
const pencilled = page => page.locator('.daybook-page .neo-grid-row:visible .neo-is-modified:visible');

/** @summary A field of the slip by the name of the line value it takes. */
const slip = (page, name) => page.locator(`.daybook-slip :is(input, textarea)[name="${name}"]`);

/** @summary The field of the cell editor, which is open on one cell at a time. */
const editor = page => page.locator('.neo-grid-editor input');

/** @summary Every cell of every line the page shows, as the page says it. */
const records = page => page.locator('.daybook-page .neo-grid-row:visible .neo-grid-cell:visible').allTextContents();

/** @summary The day as the page says it in a voice. */
const said = locale => new Intl.DateTimeFormat(locale, {
    day: 'numeric', month: 'long', timeZone: 'UTC', weekday: 'long', year: 'numeric'
}).format(new Date(today));

/** @summary Beside a standing source's hash, and left of the grid's scrollbar: the hash is 84px wide from x 10 in the cell, and the scrollbar covers its last 16px. */
const besideHash = {x: 116, y: 16};

/** @summary The boxes of the voice, the sheet and the slip, which the window's width sets in a row or in a stack. */
async function boxes(page) {
    const [form, sheet, voice] = await Promise.all(['.daybook-slip', '.daybook-sheet', '.daybook-voice'].map(selector => page.locator(selector).boundingBox()));

    return {form, sheet, voice}
}

/** @summary The foot's two counts: the lines kept and the lines in pencil. */
async function expectTally(page, kept, pencil) {
    await expect(page.locator('.daybook-tally-kept')).toHaveText(kept);
    await expect(page.locator('.daybook-tally-pencil')).toHaveText(pencil)
}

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
    await editor(page).fill(text);
    await page.keyboard.press('Enter')
}

test('the page opens on fifteen standing lines and two in pencil, and says what pencil is', async ({page}) => {
    await page.emulateMedia({colorScheme: 'light'});
    await page.goto(route);

    await expect(page.locator('.daybook')).toHaveClass(/neo-theme-clio-light/);
    await expect(page.locator('.daybook-head h1')).toHaveText('Daybook');
    await expect(page.locator('.daybook-rule')).toHaveText('Nothing is kept without a source.');
    await expect(page.locator('.daybook-lede')).toHaveText('The record of Neo.mjs, read from git: its first commit and every major release.');
    await expect(page.locator('.daybook-said')).toHaveText(said('en'));
    await expect(page.locator('.daybook-kept')).toHaveText(today);
    await expect(page.locator('.daybook-voice .daybook-hint')).toHaveText('What is said changes with the voice; what is kept does not.');
    await expect(page.locator('.daybook-slip .daybook-hint')).toHaveText('A line stands in pencil until it is kept. Keep takes every line that names a source; Erase takes the pencil off the page.');

    // Five columns, no kind among them, and no search above them
    await expect(page.locator('.daybook-page .neo-grid-header-button')).toHaveText(['No.', 'Date', 'Entry', 'Commits', 'Source']);
    await expect(page.locator('.daybook-page [data-field="kind"]')).toHaveCount(0);
    await expect(page.locator('.daybook-page .neo-grid-search-toolbar')).toHaveCount(0);

    // The standing lines, then the two that wait in pencil
    await expect(cells(page, 'no')).toHaveText(Array.from({length: 17}, (_, index) => String(index + 1).padStart(3, '0')));
    await expect(cells(page, 'entry').first()).toHaveText('Initial commit');
    await expect(cells(page, 'entry').nth(14)).toHaveText('14.1.0');
    await expect(cells(page, 'commits').nth(1)).toHaveText('5191');
    await expect(cells(page, 'source').first().locator('a')).toHaveAttribute('href', 'https://github.com/neomjs/neo/commit/cf716f9861');
    await expect(cells(page, 'source').first().locator('a')).toHaveAttribute('target', '_blank');

    // The standing lines add up to what git counts, and the commit line in pencil adds its own
    const commits = (await cells(page, 'commits').allTextContents()).map(Number);

    expect(commits).toHaveLength(17);
    expect(commits.slice(0, 15).reduce((sum, value) => sum + value, 0)).toBe(28920);
    expect(commits[15]).toBe(178);

    // While a line is in pencil, the foot's note says what pencil is; the sum waits until none is
    await expectTally(page, '15 lines kept', '2 lines in pencil');
    await expect(page.locator('.daybook-pencil-note')).toHaveText('Slanted lines are in pencil. Keep takes each one that names a source.');
    await expect(page.locator('.daybook-sum')).toBeHidden();
    await expect(page.locator('.daybook-refusal')).toBeHidden();
    await expect(pencilled(page)).toHaveCount(8);

    // The rule under the last line is the theme's default border, from the example's one role default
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

test('the two lines in pencil are a commit that names its source and a hearsay line that names none', async ({page}) => {
    await page.goto(route);

    await expect(cells(page, 'no')).toHaveCount(17);

    // 016 is the commit that added theme Clio, a record like the standing ones, one line further
    await expect(cell(page, '016', 'date')).toHaveText('2026-12-04');
    await expect(cell(page, '016', 'entry')).toHaveText('Theme Clio, light and dark');
    await expect(cell(page, '016', 'commits')).toHaveText('178');
    await expect(cell(page, '016', 'source').locator('a')).toHaveText('75621aa0ff');
    await expect(cell(page, '016', 'source').locator('a')).toHaveAttribute('href', 'https://github.com/neomjs/neo/commit/75621aa0ff');
    await expect(cell(page, '016', 'source').locator('a')).toHaveAttribute('target', '_blank');
    await expect(cell(page, '016', 'source')).not.toHaveClass(/daybook-unsourced/);
    await expect(line(page, '016').locator('.neo-is-modified')).toHaveCount(5);

    // 017 is hearsay: it has no source, and takes the day of the visit
    await expect(cell(page, '017', 'date')).toHaveText(today);
    await expect(cell(page, '017', 'entry')).toHaveText('It worked on my machine');
    await expect(cell(page, '017', 'commits')).toHaveText('');
    await expect(cell(page, '017', 'source')).toHaveText('');
    await expect(cell(page, '017', 'source')).toHaveClass(/daybook-unsourced/);
    await expect(line(page, '017').locator('.neo-is-modified')).toHaveCount(3);

    // The hearsay line is the only one that lacks a source
    await expect(page.locator('.daybook-page .neo-grid-row:visible .daybook-unsourced:visible')).toHaveCount(1)
});

test('Keep keeps the commit line, leaves the hearsay line in pencil, and keeps it once its source is typed', async ({page}) => {
    await page.goto(route);

    const foot = page.locator('.daybook-foot');

    await expect(cells(page, 'no')).toHaveCount(17);
    await expect(page.locator('.daybook-pencil-note')).toBeVisible();

    const footHeight = (await foot.boundingBox()).height;

    await page.getByRole('button', {name: 'Keep'}).click();

    // The commit line is ink and the hearsay line stays pencil. The refusal takes the note's place under the tally
    await expect(line(page, '016').locator('.neo-is-modified')).toHaveCount(0);
    await expect(line(page, '017').locator('.neo-is-modified')).toHaveCount(3);
    await expectTally(page, '16 lines kept', '1 line in pencil');
    await expect(page.locator('.daybook-refusal')).toBeVisible();
    await expect(page.locator('.daybook-refusal')).toHaveText('1 line has no source and stays in pencil.');
    await expect(page.locator('.daybook-pencil-note')).toBeHidden();
    await expect(page.locator('.daybook-sum')).toBeHidden();
    await expect.poll(async () => (await foot.boundingBox()).height).toBe(footHeight);

    // The editor opens on the source of the hearsay line, and says what it asks for
    await expect(cell(page, '017', 'source').locator('.neo-grid-editor input')).toBeFocused();
    await expect(editor(page)).toHaveAttribute('placeholder', 'a link, a hash, a page');

    await editor(page).fill('a page I read');
    await page.keyboard.press('Enter');

    await expect(cell(page, '017', 'source')).toHaveText('a page I read');
    await expect(cell(page, '017', 'source')).toHaveClass(/neo-is-modified/);
    await expect(cell(page, '017', 'source')).not.toHaveClass(/daybook-unsourced/);
    await expect(page.locator('.daybook-refusal')).toBeHidden();
    await expect(page.locator('.daybook-pencil-note')).toBeVisible();
    await expectTally(page, '16 lines kept', '1 line in pencil');

    await page.getByRole('button', {name: 'Keep'}).click();

    // Nothing is in pencil now, so the note is the sum: every line is kept, and the commit line counts
    await expect(pencilled(page)).toHaveCount(0);
    await expectTally(page, '17 lines kept', '0 lines in pencil');
    await expect(page.locator('.daybook-refusal')).toBeHidden();
    await expect(page.locator('.daybook-sum')).toHaveText('29,098 commits stand behind the kept lines.');
    await expect(cell(page, '017', 'source')).toHaveText('a page I read');
    await expect(cell(page, '017', 'source').locator('a')).toHaveCount(0)
});

test('Erase takes both lines in pencil off the page', async ({page}) => {
    await page.goto(route);

    await expect(cells(page, 'no')).toHaveCount(17);

    await page.getByRole('button', {name: 'Erase'}).click();

    await expect(cells(page, 'no')).toHaveCount(15);
    await expect(cells(page, 'entry').last()).toHaveText('14.1.0');
    await expect(pencilled(page)).toHaveCount(0);
    await expectTally(page, '15 lines kept', '0 lines in pencil');
    await expect(page.locator('.daybook-sum')).toHaveText('28,920 commits stand behind the kept lines.');
    await expect(page.locator('.daybook-refusal')).toBeHidden()
});

test('Erase gives an edited line its kept value back, and takes a line that was never kept off the page', async ({page}) => {
    await page.goto(route);

    const second = cells(page, 'entry').nth(1);

    await edit(page, second, 'Second major, edited');

    await expect(second).toHaveText('Second major, edited');
    await expect(second).toHaveClass(/neo-is-modified/);

    await pencil(page, 'Never kept');

    await expect(cells(page, 'no')).toHaveCount(18);
    await expectTally(page, '14 lines kept', '4 lines in pencil');

    await page.getByRole('button', {name: 'Erase'}).click();

    await expect(second).toHaveText('2.0.0');
    await expect(second).not.toHaveClass(/neo-is-modified/);
    await expect(cells(page, 'no')).toHaveCount(15);
    await expect(pencilled(page)).toHaveCount(0);
    await expectTally(page, '15 lines kept', '0 lines in pencil');

    // What was kept stays kept: a kept line goes back to the values it was kept with, and stays on the page
    await pencil(page, 'Kept at last', 'a page I read');
    await page.getByRole('button', {name: 'Keep'}).click();

    const kept = cells(page, 'entry').last();

    await expectTally(page, '16 lines kept', '0 lines in pencil');
    await expect(cells(page, 'source').last()).toHaveText('a page I read');
    await expect(cells(page, 'source').last().locator('a')).toHaveCount(0);

    await edit(page, kept, 'Kept at last, edited');
    await expect(kept).toHaveText('Kept at last, edited');
    await expect(kept).toHaveClass(/neo-is-modified/);

    await page.getByRole('button', {name: 'Erase'}).click();

    await expect(kept).toHaveText('Kept at last');
    await expect(cells(page, 'no')).toHaveCount(16);
    await expect(pencilled(page)).toHaveCount(0);
    await expectTally(page, '16 lines kept', '0 lines in pencil')
});

test('a new line never takes a number that a removed line left', async ({page}) => {
    await page.goto(route);

    await pencil(page, 'Kept at once', 'a page I read');
    await page.getByRole('button', {name: 'Keep'}).click();

    // 016 and 018 are kept, the hearsay line 017 is not: Erase takes it off the page
    await page.getByRole('button', {name: 'Erase'}).click();

    await expect(cells(page, 'no')).toHaveCount(17);
    await expect(cells(page, 'no').last()).toHaveText('018');

    await pencil(page, 'One more');

    await expect(cells(page, 'no')).toHaveCount(18);
    await expect(cells(page, 'no').nth(16)).toHaveText('018');
    await expect(cells(page, 'no').last()).toHaveText('019')
});

test('a line pencilled in without a source stays in pencil, until its source is typed and Keep keeps it', async ({page}) => {
    await page.goto(route);

    await pencil(page, 'A line without a source');

    // The line stands on the next row, 018, and every value in it is pencil
    await expect(cells(page, 'no')).toHaveCount(18);
    await expect(cells(page, 'no').last()).toHaveText('018');
    await expect(cell(page, '018', 'date')).toHaveText(today);
    await expect(cell(page, '018', 'entry')).toHaveText('A line without a source');
    await expect(cell(page, '018', 'commits')).toHaveText('');
    await expect(cell(page, '018', 'source')).toHaveText('');
    await expect(line(page, '018').locator('.neo-is-modified')).toHaveCount(3);
    await expectTally(page, '15 lines kept', '3 lines in pencil');
    await expect(page.locator('.daybook-pencil-note')).toBeVisible();
    await expect(slip(page, 'entry')).toHaveValue('');

    // Keep keeps the commit line, says that two lines stay in pencil, and opens the editor on the first of them
    await page.getByRole('button', {name: 'Keep'}).click();

    await expect(page.locator('.daybook-refusal')).toHaveText('2 lines have no source and stay in pencil.');
    await expect(page.locator('.daybook-sum')).toBeHidden();
    await expectTally(page, '16 lines kept', '2 lines in pencil');
    await expect(cell(page, '017', 'source').locator('.neo-grid-editor input')).toBeFocused();

    await editor(page).fill('a page I read');
    await page.keyboard.press('Enter');

    await expect(cell(page, '017', 'source')).toHaveText('a page I read');
    await expect(cell(page, '017', 'source')).toHaveClass(/neo-is-modified/);
    await expect(page.locator('.daybook-refusal')).toHaveText('1 line has no source and stays in pencil.');

    // The second Keep keeps it, and the editor moves on to the line that is left
    await page.getByRole('button', {name: 'Keep'}).click();

    await expectTally(page, '17 lines kept', '1 line in pencil');
    await expect(page.locator('.daybook-refusal')).toHaveText('1 line has no source and stays in pencil.');
    await expect(cell(page, '018', 'source').locator('.neo-grid-editor input')).toBeFocused();

    await editor(page).fill('another page I read');
    await page.keyboard.press('Enter');

    await expect(cell(page, '018', 'source')).toHaveText('another page I read');
    await expect(cell(page, '018', 'source')).toHaveClass(/neo-is-modified/);
    await expect(page.locator('.daybook-refusal')).toBeHidden();
    await expect(page.locator('.daybook-pencil-note')).toBeVisible();

    await page.getByRole('button', {name: 'Keep'}).click();

    await expect(pencilled(page)).toHaveCount(0);
    await expectTally(page, '18 lines kept', '0 lines in pencil');
    await expect(page.locator('.daybook-sum')).toHaveText('29,098 commits stand behind the kept lines.');
    await expect(cell(page, '018', 'source').locator('a')).toHaveCount(0)
});

test('a line pencilled in with a source has it as text, in pencil until Keep keeps it', async ({page}) => {
    await page.goto(route);

    await pencil(page, 'A line with a source', 'a page I read');

    await expect(cells(page, 'no')).toHaveCount(18);
    await expect(cell(page, '018', 'entry')).toHaveText('A line with a source');
    await expect(cell(page, '018', 'source')).toHaveText('a page I read');
    await expect(cell(page, '018', 'source')).not.toHaveClass(/daybook-unsourced/);
    await expect(line(page, '018').locator('.neo-is-modified')).toHaveCount(4);
    await expect(slip(page, 'entry')).toHaveValue('');
    await expect(slip(page, 'source')).toHaveValue('');
    await expectTally(page, '15 lines kept', '3 lines in pencil');

    // Keep keeps it and the commit line, and leaves the hearsay line
    await page.getByRole('button', {name: 'Keep'}).click();

    await expect(line(page, '018').locator('.neo-is-modified')).toHaveCount(0);
    await expect(line(page, '016').locator('.neo-is-modified')).toHaveCount(0);
    await expect(line(page, '017').locator('.neo-is-modified')).toHaveCount(3);
    await expectTally(page, '17 lines kept', '1 line in pencil');
    await expect(page.locator('.daybook-refusal')).toHaveText('1 line has no source and stays in pencil.');
    await expect(cell(page, '018', 'source').locator('a')).toHaveCount(0)
});

test('the voice changes every sentence, the headers, the buttons and the number format, and no cell', async ({page}) => {
    await page.goto(route);

    const headers = page.locator('.daybook-page .neo-grid-header-button');

    await expect(headers).toHaveText(['No.', 'Date', 'Entry', 'Commits', 'Source']);
    await expect(page.locator('.daybook-head .daybook-caption')).toHaveText(['said', 'kept']);
    await expect(page.locator('.daybook-voice .daybook-caption')).toHaveText('Voice');
    await expect(slip(page, 'source')).toHaveAttribute('placeholder', 'a link, a hash, a page');
    await expect(page.getByRole('button', {name: 'English', exact: true})).toHaveAttribute('aria-pressed', 'true');
    await expect(cells(page, 'no')).toHaveCount(17);

    const before = await records(page);

    expect(before).toHaveLength(17 * 5);

    await page.getByRole('button', {name: 'Deutsch', exact: true}).click();

    await expect(page.locator('.daybook-head h1')).toHaveText('Journal');
    await expect(page.locator('.daybook-rule')).toHaveText('Ohne Quelle wird nichts festgehalten.');
    await expect(page.locator('.daybook-lede')).toHaveText('Das Protokoll von Neo.mjs, aus git gelesen: der erste Commit und jedes Major-Release.');
    await expect(page.locator('.daybook-head .daybook-caption')).toHaveText(['gesagt', 'festgehalten']);
    await expect(page.locator('.daybook-voice .daybook-caption')).toHaveText('Stimme');
    await expect(page.locator('.daybook-voice .daybook-hint')).toHaveText('Was gesagt wird, wechselt mit der Stimme; was festgehalten ist, nicht.');
    await expect(page.locator('.daybook-said')).toHaveText(said('de'));
    await expect(headers).toHaveText(['Nr.', 'Datum', 'Eintrag', 'Commits', 'Quelle']);
    await expect(page.getByRole('button', {name: 'Mit Bleistift eintragen'})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Radieren'})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Festhalten'})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Deutsch', exact: true})).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.daybook-slip h2')).toHaveText('Eine neue Zeile');
    await expect(page.locator('.daybook-slip .daybook-hint')).toHaveText('Eine Zeile steht mit Bleistift da, bis sie festgehalten ist. Festhalten nimmt jede Zeile, die eine Quelle nennt; Radieren nimmt den Bleistift von der Seite.');
    await expect(slip(page, 'source')).toHaveAttribute('placeholder', 'Link, Hash oder Seite');
    await expectTally(page, '15 Zeilen festgehalten', '2 Zeilen mit Bleistift');
    await expect(page.locator('.daybook-pencil-note')).toHaveText('Schräge Zeilen stehen mit Bleistift da. Festhalten nimmt jede, die eine Quelle nennt.');

    // The record is kept, not said: every cell reads as it did
    expect(await records(page)).toEqual(before);

    // The refusal of an empty entry, and the sentence of a refused line, say themselves in the voice that is set
    await page.getByRole('button', {name: 'Mit Bleistift eintragen'}).click();
    await expect(page.locator('.daybook-slip .neo-textfield-error')).toHaveText('Eine Zeile braucht einen Eintrag.');

    await slip(page, 'entry').fill('Eine Zeile ohne Quelle');
    await page.getByRole('button', {name: 'Mit Bleistift eintragen'}).click();
    await page.getByRole('button', {name: 'Festhalten'}).click();

    await expect(page.locator('.daybook-refusal')).toHaveText('2 Zeilen haben keine Quelle und bleiben Bleistift.');
    await expectTally(page, '16 Zeilen festgehalten', '2 Zeilen mit Bleistift');
    await expect(page.locator('.daybook-sum')).toBeHidden();

    await page.getByRole('button', {name: 'English', exact: true}).click();

    await expect(page.locator('.daybook-head h1')).toHaveText('Daybook');
    await expect(headers).toHaveText(['No.', 'Date', 'Entry', 'Commits', 'Source']);
    await expect(page.locator('.daybook-voice .daybook-hint')).toHaveText('What is said changes with the voice; what is kept does not.');
    await expect(slip(page, 'source')).toHaveAttribute('placeholder', 'a link, a hash, a page');
    await expect(page.locator('.daybook-refusal')).toHaveText('2 lines have no source and stay in pencil.');
    await expectTally(page, '16 lines kept', '2 lines in pencil');

    // Erase takes the two lines that were never kept off the page. The commit line was kept, and its commits stay behind
    await page.getByRole('button', {name: 'Erase'}).click();

    await expect(cells(page, 'no')).toHaveCount(16);
    await expect(page.locator('.daybook-refusal')).toBeHidden();
    await expectTally(page, '16 lines kept', '0 lines in pencil');
    await expect(page.locator('.daybook-sum')).toHaveText('29,098 commits stand behind the kept lines.')
});

test('the page can start in German', async ({page}) => {
    await page.goto(route + '?lang=de');

    await expect(page.locator('.daybook-head h1')).toHaveText('Journal');
    await expect(page.locator('.daybook-page .neo-grid-header-button')).toHaveText(['Nr.', 'Datum', 'Eintrag', 'Commits', 'Quelle']);
    await expect(page.getByRole('button', {name: 'Festhalten'})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Deutsch', exact: true})).toHaveAttribute('aria-pressed', 'true');
    await expectTally(page, '15 Zeilen festgehalten', '2 Zeilen mit Bleistift');
    await expect(page.locator('.daybook-pencil-note')).toHaveText('Schräge Zeilen stehen mit Bleistift da. Festhalten nimmt jede, die eine Quelle nennt.');

    // One line is left in pencil, and the refusal says so in the singular
    await page.getByRole('button', {name: 'Festhalten'}).click();

    await expect(page.locator('.daybook-refusal')).toHaveText('1 Zeile hat keine Quelle und bleibt Bleistift.');
    await expectTally(page, '16 Zeilen festgehalten', '1 Zeile mit Bleistift');

    // With the pencil off the page the note is the sum, in German digits
    await page.getByRole('button', {name: 'Radieren'}).click();

    await expectTally(page, '16 Zeilen festgehalten', '0 Zeilen mit Bleistift');
    await expect(page.locator('.daybook-sum')).toHaveText('29.098 Commits stehen hinter den festgehaltenen Zeilen.')
});

test('a third voice says only what it says differently, and German says the rest', async ({page}) => {
    await page.goto(route);

    await expect(cells(page, 'no')).toHaveCount(17);

    const before = await records(page);

    await page.getByRole('button', {name: 'Denglisch', exact: true}).click();

    // Its own sentences, under a private-use language tag
    await expect(page.locator('.daybook')).toHaveAttribute('lang', 'de-x-clio');
    await expect(page.locator('.daybook-head h1')).toHaveText('Daybook');
    await expect(page.locator('.daybook-rule')).toHaveText('Ohne Source steht nichts fest.');
    await expect(page.locator('.daybook-slip h2')).toHaveText('Ein neuer Draft');
    await expect(page.locator('.daybook-slip .daybook-hint')).toHaveText('Eine Zeile ist Draft, bis sie feststeht. Festhalten nimmt jede Zeile mit Source; der Rest bleibt Draft, bis er verworfen wird.');
    await expect(page.locator('.daybook-voice .daybook-hint')).toHaveText('Was gesagt wird, wechselt mit der Stimme; was feststeht, nicht.');
    await expectTally(page, '15 Zeilen stehen fest', '2 Zeilen sind Draft');
    await expect(page.getByRole('button', {name: 'Drafts verwerfen'})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Denglisch', exact: true})).toHaveAttribute('aria-pressed', 'true');

    // German where it has none: the page's own catalog, and German digits and dates
    await expect(page.locator('.daybook-page .neo-grid-header-button')).toHaveText(['Nr.', 'Datum', 'Eintrag', 'Commits', 'Source']);
    await expect(page.locator('.daybook-head .daybook-caption')).toHaveText(['gesagt', 'festgehalten']);
    await expect(page.locator('.daybook-voice .daybook-caption')).toHaveText('Stimme');
    await expect(page.locator('.daybook-lede')).toHaveText('Das Protokoll von Neo.mjs, aus git gelesen: der erste Commit und jedes Major-Release.');
    await expect(page.getByRole('button', {name: 'Festhalten'})).toBeVisible();
    await expect(page.locator('.daybook-pencil-note')).toHaveText('Schräge Zeilen sind Drafts. Festhalten nimmt jeden, der eine Source nennt.');
    await expect(page.locator('.daybook-said')).toHaveText(said('de'));

    expect(await records(page)).toEqual(before);

    // A refused line says so in this voice, in the singular and in the plural
    await page.getByRole('button', {name: 'Festhalten'}).click();

    await expect(page.locator('.daybook-refusal')).toHaveText('1 Zeile hat keine Source und bleibt Draft.');
    await expectTally(page, '16 Zeilen stehen fest', '1 Zeile ist Draft');

    await slip(page, 'entry').fill('Eine Zeile ohne Source');
    await page.getByRole('button', {name: 'Als Draft eintragen'}).click();
    await page.getByRole('button', {name: 'Festhalten'}).click();

    await expect(page.locator('.daybook-refusal')).toHaveText('2 Zeilen haben keine Source und bleiben Draft.');
    await expectTally(page, '16 Zeilen stehen fest', '2 Zeilen sind Draft');

    // The sum is one of the sentences German says for it, in German digits
    await page.getByRole('button', {name: 'Drafts verwerfen'}).click();

    await expectTally(page, '16 Zeilen stehen fest', '0 Zeilen sind Draft');
    await expect(page.locator('.daybook-sum')).toHaveText('29.098 Commits stehen hinter den festgehaltenen Zeilen.')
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
    await expectTally(page, '14 lines kept', '3 lines in pencil');

    await page.locator('.daybook-voice').getByRole('button', {name: /^Theme: /}).click();
    await page.getByRole('menuitemradio', {name: 'In Order Dark'}).click();

    await expect(view).toHaveClass(/neo-theme-clio-dark/);
    await expect(slip(page, 'entry')).toHaveValue('A draft that stays');
    await expect(slip(page, 'source')).toHaveValue('a source that stays');
    await expect(third).toHaveText('Third major, pencilled');
    await expect(third).toHaveClass(/neo-is-modified/);
    await expect(line(page, '016').locator('.neo-is-modified')).toHaveCount(5);
    await expect(line(page, '017').locator('.neo-is-modified')).toHaveCount(3);
    await expectTally(page, '14 lines kept', '3 lines in pencil')
});

test('the sheet holds the head, the lines and the foot, and lies left of the voice and the slip', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(route);

    // The sheet is the page's main, and holds all three
    await expect(page.locator('main.daybook-sheet > header.daybook-head')).toHaveCount(1);
    await expect(page.locator('main.daybook-sheet > .daybook-page')).toHaveCount(1);
    await expect(page.locator('main.daybook-sheet > footer.daybook-foot')).toHaveCount(1);
    await expect(page.locator('.daybook-sheet .daybook-voice, .daybook-sheet .daybook-slip')).toHaveCount(0);

    // The voice holds the picker and the scheme switch
    const voice = page.locator('.daybook-voice');

    await expect(voice.getByRole('button', {name: 'English', exact: true})).toBeVisible();
    await expect(voice.getByRole('button', {name: 'Deutsch', exact: true})).toBeVisible();
    await expect(voice.getByRole('button', {name: 'Denglisch', exact: true})).toBeVisible();
    await expect(voice.getByRole('button', {name: /^Theme: /})).toBeVisible();

    // The slip is the form
    const form = page.locator('form.daybook-slip');

    await expect(form).toHaveCount(1);
    await expect(form.locator('h2')).toHaveText('A new line');
    await expect(slip(page, 'entry')).toBeVisible();
    await expect(slip(page, 'source')).toBeVisible();
    await expect(form.getByRole('button', {name: 'Pencil it in'})).toBeVisible();

    // The sheet keeps its measure, and the voice and the slip lie on its right, in a column of their own
    const box = await boxes(page);

    expect(box.sheet.width).toBeLessThanOrEqual(880);
    expect(box.sheet.x + box.sheet.width).toBeLessThanOrEqual(box.voice.x);
    expect(box.sheet.x + box.sheet.width).toBeLessThanOrEqual(box.form.x);
    expect(box.form.width).toBe(300)
});

test('the cloth shows: the sheet lies on it, and the voice paints nothing', async ({page}) => {
    await page.emulateMedia({colorScheme: 'light'});
    await page.goto(route);

    await expect(page.locator('.daybook')).toHaveClass(/neo-theme-clio-light/);
    await expect(cells(page, 'no')).toHaveCount(17);

    const paint = selector => page.locator(selector).evaluate(node => getComputedStyle(node).backgroundColor),
          cloth = await paint('.daybook'),
          paper = await paint('.daybook-sheet');

    expect(cloth).not.toBe('rgba(0, 0, 0, 0)');
    expect(paper).not.toBe('rgba(0, 0, 0, 0)');
    expect(cloth).not.toBe(paper);
    expect(await paint('.daybook-voice')).toBe('rgba(0, 0, 0, 0)')
});

test('the sheet is as tall as its lines and the ruled line below them, and grows with them', async ({page}) => {
    await page.goto(route);

    const view   = page.locator('.daybook-page .neo-grid-view'),
          height = async () => (await view.boundingBox()).height;

    await expect(cells(page, 'no')).toHaveCount(17);

    // Seventeen lines and one ruled line, 32px each, and nothing to scroll
    await expect.poll(height).toBe(18 * 32);
    expect(await view.evaluate(node => node.scrollHeight <= node.clientHeight)).toBe(true);

    await pencil(page, 'One line more');

    await expect(cells(page, 'no')).toHaveCount(18);
    await expect.poll(height).toBe(19 * 32);
    expect(await view.evaluate(node => node.scrollHeight <= node.clientHeight)).toBe(true)
});

test('in a short window the sheet stays inside the window with its foot in sight, and its lines scroll', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 700});
    await page.goto(route);

    const view  = page.locator('.daybook-page .neo-grid-view'),
          sheet = page.locator('.daybook-sheet'),
          foot  = page.locator('.daybook-foot');

    await expect(cells(page, 'no').first()).toHaveText('001');

    // The grid reacts to the size of its sheet within a moment
    await expect.poll(async () => {
        const box = await sheet.boundingBox();

        return box.y + box.height
    }).toBeLessThanOrEqual(700);

    await expect(foot).toBeInViewport({ratio: 1});
    await expect(page.getByRole('button', {name: 'Keep'})).toBeInViewport({ratio: 1});

    // A daybook opens where the writing is: the last line is in sight, above the foot
    await expect(line(page, '017')).toBeInViewport({ratio: 1});

    // The view is shorter than its seventeen lines, and scrolls: the first line in sight begins under the headers
    expect((await view.boundingBox()).height).toBeLessThan(17 * 32);
    expect(await view.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
    await expect.poll(() => view.evaluate(node => node.scrollTop % 32)).toBe(0);

    // A taller window gives the lines their room back
    await page.setViewportSize({width: 1440, height: 1400});

    await expect.poll(async () => (await view.boundingBox()).height).toBe(18 * 32);
    expect(await view.evaluate(node => node.scrollHeight <= node.clientHeight)).toBe(true)
});

test('below 1140px the voice, the sheet and the slip stack in that order, and at phone width the page does not overflow', async ({page}) => {
    /** @summary Whether the sheet lies under the voice, and the slip under the sheet and at its left edge. */
    const stack = async () => {
        const box = await boxes(page);

        return {
            sheetUnderVoice: box.sheet.y >= box.voice.y + box.voice.height - 1,
            slipUnderSheet : box.form.y >= box.sheet.y + box.sheet.height - 1,
            slipAtSheetEdge: Math.abs(box.form.x - box.sheet.x) <= 1
        }
    };

    /** @summary Whether the voice and the slip lie on the right of the sheet. */
    const row = async () => {
        const box = await boxes(page);

        return {
            slipRightOfSheet : box.form.x >= box.sheet.x + box.sheet.width,
            voiceRightOfSheet: box.voice.x >= box.sheet.x + box.sheet.width
        }
    };

    await page.setViewportSize({width: 1139, height: 900});
    await page.goto(route);

    await expect(cells(page, 'no').first()).toHaveText('001');
    await expect.poll(stack).toEqual({sheetUnderVoice: true, slipUnderSheet: true, slipAtSheetEdge: true});

    // At phone width the same order holds, and nothing reaches past the window
    await page.setViewportSize({width: 390, height: 844});

    await expect.poll(stack).toEqual({sheetUnderVoice: true, slipUnderSheet: true, slipAtSheetEdge: true});
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await expect.poll(() => page.locator('.daybook').evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);

    // A window of 1141px puts the voice and the slip on the right of the sheet again
    await page.setViewportSize({width: 1141, height: 900});

    await expect.poll(row).toEqual({slipRightOfSheet: true, voiceRightOfSheet: true})
});

test('a narrow window opens where the writing is: the voice is a bar, and the sheet below it stays inside the window', async ({page}) => {
    // A window below 1140px, the catalog's cover camera, and a phone
    for (const [width, height] of [[1139, 900], [960, 540], [390, 844]]) {
        await page.setViewportSize({height, width});
        await page.goto(route);

        const sheet = page.locator('.daybook-sheet'),
              view  = page.locator('.daybook-page .neo-grid-view'),
              voice = page.locator('.daybook-voice');

        // A short view holds only the lines around the ones in sight, so the last line says the page is there
        await expect(cell(page, '017', 'no')).toBeVisible();

        // The grid reacts to the size of its sheet within a moment
        await expect.poll(async () => {
            const box = await sheet.boundingBox();

            return box.y + box.height
        }).toBeLessThanOrEqual(height);

        // The bar holds the picker and the scheme switch; what a change of voice changes is said beside a wide sheet
        await expect(voice.getByRole('button', {name: 'Denglisch', exact: true})).toBeInViewport({ratio: 1});
        await expect(voice.getByRole('button', {name: /^Theme: /})).toBeInViewport({ratio: 1});
        await expect(voice.locator('.daybook-hint')).toBeHidden();

        // The last line is in sight above the foot, and the first line in sight begins under the headers
        await expect(cell(page, '017', 'no')).toBeInViewport({ratio: 1});
        await expect(page.locator('.daybook-foot')).toBeInViewport({ratio: 1});
        await expect(page.getByRole('button', {name: 'Keep'})).toBeInViewport({ratio: 1});
        await expect.poll(() => view.evaluate(node => node.scrollTop % 32)).toBe(0)
    }
});

test('the page opens on the line that waits for a source: its row and its empty source cell are the selection, and no focus moves', async ({page}) => {
    // The page's own width, the catalog's cover camera, and a phone that scrolls to the line and one tall enough not to:
    // a phone renders the columns in sight, and so not the source
    for (const [width, height, rendersSource] of [[1440, 900, true], [960, 540, true], [390, 844, false], [390, 1400, false]]) {
        await page.setViewportSize({height, width});
        await page.goto(route);

        // The hearsay line names no source: its row is the one selected row
        await expect(page.locator('.daybook-page .neo-grid-row.neo-selected:visible')).toHaveCount(1);
        await expect(line(page, '017')).toHaveClass(/neo-selected/);

        // Its empty source cell is the one selected cell
        if (rendersSource) {
            await expect(cell(page, '017', 'source')).toHaveClass(/daybook-unsourced/);
            await expect(page.locator('.daybook-page .neo-grid-row:visible .neo-grid-cell.neo-selected:visible')).toHaveCount(1);
            await expect(cell(page, '017', 'source')).toHaveClass(/neo-selected/)
        }

        // Nothing took the focus, no editor opened, and the line is in sight
        await expect(page.locator('.daybook-page:focus-within')).toHaveCount(0);
        await expect(editor(page)).toHaveCount(0);
        await expect(line(page, '017')).toBeInViewport({ratio: 1})
    }
});

test('what a visitor types is shown as text and never as markup', async ({page}) => {
    await page.goto(route);

    await pencil(page, '<b>x</b>', '<i>y</i>');

    await expect(cell(page, '018', 'entry')).toHaveText('<b>x</b>');
    await expect(cell(page, '018', 'source')).toHaveText('<i>y</i>');
    await expect(page.locator('.daybook-page .neo-grid-cell').locator('b, i')).toHaveCount(0);
    await expect(cell(page, '018', 'source').locator('a')).toHaveCount(0);

    // A note that names a commit's hash is the visitor's text, and no link
    await pencil(page, 'A note on a commit', 'cf716f9861');

    await expect(cell(page, '019', 'source')).toHaveText('cf716f9861');
    await expect(cell(page, '019', 'source').locator('a')).toHaveCount(0);

    await edit(page, cells(page, 'entry').nth(3), '<u>z</u>');

    await expect(cells(page, 'entry').nth(3)).toHaveText('<u>z</u>');
    await expect(page.locator('.daybook-page .neo-grid-cell u')).toHaveCount(0);

    // A standing source a visitor edited is the visitor's text now, and no link
    await edit(page, cells(page, 'source').nth(3), 'a page of mine', besideHash);

    await expect(cells(page, 'source').nth(3)).toHaveText('a page of mine');
    await expect(cells(page, 'source').nth(3).locator('a')).toHaveCount(0)
});
