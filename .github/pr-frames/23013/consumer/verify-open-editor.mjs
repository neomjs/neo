import assert             from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {createRequire}    from 'node:module';
import path               from 'node:path';

const [workspace, origin, output] = process.argv.slice(2);
const require                     = createRequire(path.join(workspace, 'package.json'));
const {chromium, expect}          = require('@playwright/test');
const browser                     = await chromium.launch({channel: 'chrome', headless: true});

try {
    const page = await browser.newPage({viewport: {width: 1100, height: 680}, reducedMotion: 'reduce'});
    const url  = new URL('/apps/threaddesk/index.html', origin);
    url.searchParams.set('light', 'neo-theme-thread-desk-light');
    url.searchParams.set('dark', 'neo-theme-thread-desk-dark');
    await page.goto(url.href);
    const cell = page.locator('#specimen-grid .neo-grid-cell').filter({hasText: /^Beacon$/});
    await cell.click();
    await page.keyboard.press('F2');
    const editor = page.locator('#specimen-grid input:visible');
    const draft  = 'Beacon unfinished';
    await editor.fill(draft);
    await editor.evaluate(input => input.setSelectionRange(7, 17));
    const original     = await editor.elementHandle();
    const observations = [];
    await mkdir(output, {recursive: true});

    for (const [label, scheme] of [['Pair Dark','dark'], ['Pair Light','light']]) {
        await page.getByText(label, {exact: true}).evaluate(node => node.closest('button').click());
        await expect(editor).toHaveCSS('color-scheme', scheme);
        const state = await editor.evaluate((input, firstInput) => ({
            sameInput    : input === firstInput,
            focused      : document.activeElement === input,
            value        : input.value,
            textSelection: [input.selectionStart, input.selectionEnd],
            cellSelected : input.closest('.neo-grid-cell').classList.contains('neo-selected'),
            record       : input.closest('.neo-grid-row').querySelector('.neo-grid-cell').innerText
        }), original);
        assert.deepEqual(state, {
            sameInput: true, focused: true, value: draft, textSelection: [7, 17], cellSelected: true, record: '102'
        });
        observations.push({scheme, ...state});
        await page.screenshot({path: path.join(output, 'open-editor-' + scheme + '.png'), animations: 'disabled'});
    }

    // Cancelling must reveal the original value. A prior implicit commit would fail this check.
    await editor.press('Escape');
    await expect(cell).toHaveText('Beacon');
    await expect(cell).not.toHaveClass(/neo-is-modified/);
    await original.dispose();
    const result = {browser: browser.version(), observations, valueAfterEscape: await cell.innerText()};
    await writeFile(path.join(output, 'open-editor.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result));
} finally {
    await browser.close();
}
