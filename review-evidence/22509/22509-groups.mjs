// #22509: the segmented groups inside bars at one tree: computed fill, classes, and whether they are toolbars.
// Usage: node 22509-groups.mjs <tree> <scheme>
import http            from 'node:http';
import path            from 'node:path';
import {once}          from 'node:events';
import {createRequire} from 'node:module';

const [tree, scheme] = process.argv.slice(2),
      {chromium}     = createRequire(path.join(tree, 'package.json'))('playwright'),
      {createFileServer} = await import(path.join(tree, 'buildScripts/util/fileServer.mjs')),
      files  = createFileServer({root: tree, spaRoot: false, freshness: {onRequest() {}, onListening() {}}}),
      server = http.createServer((req, res) => files.emit('request', req, res)),
      groups = {
          'examples/board/cardDesigns': '.editorial-segmented', 'examples/gantt/basic': '.project-zoom-group',
          'examples/gantt/bigData': '.programme-zoom-group', 'examples/scheduler/basic': '.studio-zoom-group',
          'examples/scheduler/dragAndResize': '.depot-snap-group', 'examples/scheduler/timeZones': '.tz-zones',
          'examples/scheduler/zoom': '.venue-levels'
      };

server.listen(0, '127.0.0.1');
await once(server, 'listening');
const browser = await chromium.launch();

for (const [surface, sel] of Object.entries(groups)) {
    const ctx = await browser.newContext({viewport: {width: 1280, height: 800}, colorScheme: scheme.endsWith('dark') ? 'dark' : 'light'}),
          page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/${surface}/index.html?theme=${scheme}`);
    await page.locator(sel).first().waitFor({timeout: 30000});
    await page.waitForTimeout(1500);
    console.log(surface, JSON.stringify(await page.evaluate(s => [...document.querySelectorAll(s)].map(el => ({
        bg: getComputedStyle(el).backgroundColor, toolbar: el.classList.contains('neo-toolbar'),
        segmented: el.classList.contains('neo-segmented-button'), bar: getComputedStyle(el.parentElement.closest('.neo-toolbar') || document.body).backgroundColor
    })), sel)));
    await ctx.close()
}
await browser.close();
server.close();
