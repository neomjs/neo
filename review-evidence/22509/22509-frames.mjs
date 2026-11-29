// #22509 AC-2: released (neomjs.com) / dev / head frames of each bar, both schemes, with the inner and bar fills.
// Usage: node 22509-frames.mjs <dev tree> <head tree>
import fs              from 'node:fs';
import http            from 'node:http';
import path            from 'node:path';
import {once}          from 'node:events';
import {createRequire} from 'node:module';

const [devTree, headTree] = process.argv.slice(2),
      out      = path.join(path.dirname(new URL(import.meta.url).pathname), '22509-frames'),
      require  = createRequire(path.join(headTree, 'package.json')),
      {chromium} = require('playwright'),
      UA       = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
      surfaces = process.argv[4] === 'segmented' ? [
          {name: 'board-carddesigns-segmented', url: 'examples/board/cardDesigns/index.html', inner: '.editorial-segmented', bar: null}
      ] : process.argv[4] === 'groups' ? [
          {name: 'gantt-basic-zoom',        url: 'examples/gantt/basic/index.html',             inner: '.project-zoom-group',   bar: null},
          {name: 'gantt-bigdata-zoom',      url: 'examples/gantt/bigData/index.html',           inner: '.programme-zoom-group', bar: null},
          {name: 'scheduler-basic-zoom',    url: 'examples/scheduler/basic/index.html',         inner: '.studio-zoom-group',    bar: null},
          {name: 'scheduler-dragresize-snap', url: 'examples/scheduler/dragAndResize/index.html', inner: '.depot-snap-group',   bar: null},
          {name: 'scheduler-timezones-track', url: 'examples/scheduler/timeZones/index.html',   inner: '.tz-zones',             bar: null},
          {name: 'scheduler-zoom-track',    url: 'examples/scheduler/zoom/index.html',          inner: '.venue-levels',         bar: null}
      ] : [
          {name: 'portal-header', url: 'apps/portal/index.html',                 inner: '.portal-header-actions',         bar: '.portal-header-toolbar', switcher: true},
          {name: 'sidebyside',    url: 'examples/layout/sideBySide/index.html',  inner: '.examples-layouts-group',        bar: null},
          {name: 'breadcrumb',    url: 'examples/toolbar/breadcrumb/index.html', inner: '.neo-breadcrumb-folders-header', bar: '.neo-breadcrumb-toolbar', region: true}
      ];

fs.mkdirSync(out, {recursive: true});

async function serve(root) {
    const {createFileServer} = await import(path.join(root, 'buildScripts/util/fileServer.mjs')),
          files              = createFileServer({root, spaRoot: false, freshness: {onRequest() {}, onListening() {}}}),
          server             = http.createServer((req, res) => files.emit('request', req, res));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return {server, origin: `http://127.0.0.1:${server.address().port}`}
}

const dev     = await serve(devTree),
      head    = await serve(headTree),
      browser = await chromium.launch(),
      report  = [],
      observed = page => page.evaluate(() => [...document.querySelectorAll('[class*="neo-theme-"]')]
          .flatMap(el => [...el.classList]).find(c => /^neo-theme-(neo-)?(light|dark)$/.test(c)) || null);

for (const s of surfaces) {
    for (const scheme of ['light', 'dark']) {
        const theme = `neo-theme-neo-${scheme}`;
        for (const [side, base] of [['released', 'https://neomjs.com'], ['dev', dev.origin], ['head', head.origin]]) {
            const context = await browser.newContext({viewport: {width: 1280, height: 800}, colorScheme: scheme, ...(side === 'released' && {userAgent: UA})}),
                  page    = await context.newPage(),
                  row     = {surface: s.name, scheme, side};
            try {
                await page.goto(`${base}/${s.url}?theme=${theme}`, {waitUntil: 'load', timeout: 60000});
                await page.locator(s.inner).first().waitFor({timeout: 45000});
                await page.waitForTimeout(2500);

                if (s.switcher && !String(await observed(page)).endsWith(scheme)) {
                    const button = page.locator('[aria-label="Switch Theme"], .portal-header-actions .neo-button:has(.fa-moon), .portal-header-actions .neo-button:has(.fa-sun)').first();
                    await button.click();
                    await page.waitForFunction(sc => [...document.querySelectorAll('[class*="neo-theme-"]')].some(el => [...el.classList].some(c => c.endsWith(`-${sc}`) && c.startsWith('neo-theme-'))), scheme, {timeout: 15000});
                    await page.mouse.move(1, 1);
                    await page.waitForTimeout(1500)
                }

                Object.assign(row, await page.evaluate(([innerSel, barSel]) => {
                    const el = document.querySelector(innerSel),
                          b  = barSel ? document.querySelector(barSel) : el.closest('.neo-toolbar'),
                          bg = n => n && getComputedStyle(n).backgroundColor;
                    return {inner: bg(el), bar: bg(b)}
                }, [s.inner, s.bar]), {observed: await observed(page)});

                const target = s.region ? page.locator(s.inner).first() : (s.bar ? page.locator(s.bar).first() : page.locator(s.inner).first().locator('xpath=ancestor::*[contains(@class,"neo-toolbar")][1]')),
                      box    = await target.boundingBox(),
                      clip   = {x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: Math.min(1280 - Math.max(0, box.x - 8), box.width + 16), height: box.height + 24},
                      file   = `${s.name}-${scheme}-${side}.png`;

                await page.screenshot({clip, path: path.join(out, file)});
                row.file = file
            } catch (error) {
                row.error = String(error.message).slice(0, 160)
            }
            report.push(row);
            console.log(JSON.stringify(row));
            await context.close()
        }
    }
}

fs.writeFileSync(path.join(out, process.argv[4] === 'groups' ? 'frames-groups.json' : 'frames.json'), JSON.stringify(report, null, 1));
await browser.close();
dev.server.close();
head.server.close();
