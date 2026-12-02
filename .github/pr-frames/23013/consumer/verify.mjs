import assert             from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {createRequire}    from 'node:module';
import path               from 'node:path';

const [workspace, origin, output, phase, baseStyle] = process.argv.slice(2);
const require                                       = createRequire(path.join(workspace, 'package.json'));
const {chromium, expect}                            = require('@playwright/test');
const browser                                       = await chromium.launch({channel: 'chrome', headless: true});

try {
    await mkdir(output, {recursive: true});
    const page   = await browser.newPage({viewport: {width: 1100, height: 680}, reducedMotion: 'reduce'});
    const errors = [], failedRequests = [], sheets = new Set();
    page.on('pageerror', e => { errors.push(e.message); console.error('Page exception:', e.message); });
    page.on('response', r => {
        const uri = new URL(r.url());
        if (r.status() >= 400 && !uri.pathname.endsWith('/favicon.ico')) {
            failedRequests.push([r.status(), uri.pathname]);
            console.error('Unsuccessful response:', r.status(), uri.pathname);
        }
        if (uri.pathname.includes('/theme-thread-desk/') && uri.pathname.endsWith('.css')) sheets.add(uri.pathname);
    });
    let uri = new URL('/apps/threaddesk/index.html', origin);
    if (phase === 'starter') {
        await page.goto(uri.href);
        await expect(page.getByText('Welcome to your new Neo.mjs App.', {exact: true})).toBeVisible({timeout: 20000});
        console.log('Generated starter opened:', workspace);
    } else {
        for (const [key, val] of Object.entries({light:'neo-theme-thread-desk-light',dark:'neo-theme-thread-desk-dark'})) uri.searchParams.set(key, val);
        await page.goto(uri.href);
        const first = page.locator('#specimen-grid .neo-grid-cell').filter({hasText: /^Beacon$/});
        await first.click({timeout:20000});
        await page.keyboard.press('F2');
        const editor = page.locator('#specimen-grid input:visible');
        await editor.fill('Beacon edit');
        await editor.press('Enter');
        const cell  = page.locator('#specimen-grid .neo-is-modified').filter({hasText:'Beacon edit'});
        const field = page.getByRole('combobox', {name:'Status'});
        await page.locator('#specimen-note input').focus();
        await page.keyboard.press('Tab');
        await expect(field).toBeFocused();
        await field.evaluate(n => { window.retainedEditorInput = n; });
        const samples = [];
        for (const [scheme,label] of [['light','Pair Light'],['dark','Pair Dark'],['light','Pair Light']]) {
            // Invoke the public switch button without a pointer focus transfer.
            await page.getByText(label,{exact:true}).evaluate(n => n.closest('button').click());
            await expect(page.locator('.neo-specimen-themes').locator('..')).toHaveClass(new RegExp('neo-theme-thread-desk-'+scheme));
            await expect(field).toBeFocused();
            await expect(page.locator('#specimen-picker')).toHaveClass(/neo-focus/);
            await expect(cell).toHaveClass(/neo-selected/);
            await expect(cell).toHaveText('Beacon edit');
            assert(await field.evaluate(n => window.retainedEditorInput === n));
            const sample = await cell.evaluate(n => {
                const controls = document.querySelector('.neo-specimen-themes');
                const wrapper  = document.querySelector('#specimen-picker .neo-input-wrapper');
                const button   = controls.querySelector('button');
                const row      = n.closest('.neo-grid-row');
                return {record:row.querySelector('.neo-grid-cell').innerText, radius:getComputedStyle(button).borderRadius,
                    cell:n.innerText,selected:n.classList.contains('neo-selected'),modified:n.classList.contains('neo-is-modified'),
                    active:document.activeElement.id, focusEdge:getComputedStyle(wrapper).borderTopColor,
                    rowFill:getComputedStyle(row.querySelector('.neo-grid-cell')).backgroundColor};
            });
            assert.equal(sample.record,'102');
            assert.equal(sample.radius, phase === 'custom' ? '9999px' : baseStyle);
            samples.push({scheme,...sample});
            await page.evaluate(() => document.fonts.ready);
            await page.screenshot({path:path.join(output, phase+'-'+scheme+'.png'),animations:'disabled'});
        }
        assert(sheets.size > 0, 'expected workspace-built theme CSS to be requested');
        assert.deepEqual(errors,[]);
        assert.deepEqual(failedRequests,[]);
        const result = {url:uri.href,browser:browser.version(),samples,sheets:[...sheets].sort(),errors,failedRequests};
        await writeFile(path.join(output, phase+'.json'),JSON.stringify(result,null,2)+'\n');
        console.log(JSON.stringify({phase,samples,workspaceSheets:sheets.size}));
    }
} finally {
    await browser.close();
}
