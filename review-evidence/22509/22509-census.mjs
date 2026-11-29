// #22509 AC-3: fills inside bars, head against 14.0 (neomjs.com). Adapted from #22490's seam-census.mjs: serves the
// head tree itself and enumerates every surface whose neo-config.json offers theme Neo.
// Usage: node 22509-census.mjs <head-tree> <scheme: neo-theme-neo-dark|neo-theme-neo-light>
import fs              from 'node:fs';
import http            from 'node:http';
import path            from 'node:path';
import {once}          from 'node:events';
import {createRequire} from 'node:module';
import {execSync}      from 'node:child_process';

const [tree, scheme = 'neo-theme-neo-dark', only] = process.argv.slice(2),
      require    = createRequire(path.join(tree, 'package.json')),
      {chromium} = require('playwright'),
      UA         = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      surfaces   = execSync(`grep -rl --include=neo-config.json "neo-theme-neo-dark" examples apps`, {cwd: tree, encoding: 'utf8'})
          .trim().split('\n').map(f => path.dirname(f)).sort().filter(s => !only || only.split(',').includes(s)),
      {createFileServer} = await import(path.join(tree, 'buildScripts/util/fileServer.mjs')),
      files      = createFileServer({root: tree, spaRoot: false, freshness: {onRequest() {}, onListening() {}}}),
      server     = http.createServer((req, res) => files.emit('request', req, res));

server.listen(0, '127.0.0.1');
await once(server, 'listening');

const head    = `http://127.0.0.1:${server.address().port}`,
      browser = await chromium.launch({headless: true}),
      result  = {};

async function census(base, surface) {
    const ctx  = await browser.newContext({viewport: {width: 1280, height: 800}, userAgent: UA, colorScheme: scheme.endsWith('dark') ? 'dark' : 'light'}),
          page = await ctx.newPage();
    try {
        await page.goto(`${base}/${surface}/index.html?theme=${scheme}`, {timeout: 45000});
        await page.waitForFunction(() => window.Neo && document.querySelector('.neo-viewport, .neo-container'), null, {timeout: 30000});
        await new Promise(r => setTimeout(r, 1500));
        return await page.evaluate(() => {
            const out = [], skip = '.neo-button, .neo-field, input, textarea, select, .neo-toolbar, svg, canvas, img';
            for (const bar of document.querySelectorAll('.neo-toolbar')) {
                const barBg = getComputedStyle(bar).backgroundColor;
                for (const el of bar.querySelectorAll('*')) {
                    if (el.parentElement.closest('.neo-toolbar') !== bar || el.matches(skip) || el.closest('.neo-button, .neo-field')) continue;
                    const bg = getComputedStyle(el).backgroundColor, r = el.getBoundingClientRect();
                    if (/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(bg) || bg === barBg || r.width < 8 || r.height < 8) continue;
                    out.push(`${String(el.className).split(' ').filter(c => !/^neo-(flex|layout|hbox|vbox)/.test(c)).slice(0, 3).join('.')} ${Math.round(r.width)}x${Math.round(r.height)} ${bg} on ${barBg}`)
                }
            }
            return out
        })
    } catch (e) {
        return [`ERROR ${String(e.message).slice(0, 80)}`]
    } finally {
        await ctx.close()
    }
}

let flagged = 0;
for (const surface of surfaces) {
    const at = await census(head, surface);
    if (!at.length) continue;
    const released = await census('https://neomjs.com', surface);
    result[surface] = {head: at, released};
    flagged++;
    console.log(`## ${surface}\n  head:     ${at.join('\n            ')}\n  released: ${released.join('\n            ') || '(none)'}`)
}
console.log(`SURFACES ${surfaces.length} · with a fill inside a bar at head: ${flagged}`);
fs.writeFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), `22509-census-${scheme.replace('neo-theme-neo-', '')}${only ? '-subset' : ''}${tree.includes('22509-base') ? '-dev' : ''}.json`), JSON.stringify(result, null, 1));
await browser.close();
server.close();
