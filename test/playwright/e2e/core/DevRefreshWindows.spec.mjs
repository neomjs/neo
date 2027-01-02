import fs   from 'node:fs';
import os   from 'node:os';
import path from 'node:path';

import {expect, test}                              from '../../fixtures.mjs';
import {createFileServer, DEV_RELOAD_PATH, listen} from '../../../../buildScripts/util/fileServer.mjs';

/**
 * @summary A save reaches every open window of the browser, however many there are.
 *
 * A browser opens six connections to one address at most. While each window held one for its stream of saves, the
 * seventh window never loaded, and the six open ones got nothing more either. The windows share one stream now, so
 * this opens more of them than there are connections, and then closes the one that holds the stream.
 */
const
    CONNECTIONS = 6,
    PAGE        = '/apps/demo/index.html';

test('eight windows refresh on save over one stream, and the next one takes it over', async ({context}) => {
    const root    = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-dev-refresh-')),
          css     = path.join(root, 'apps/demo/app.css'),
          windows = [],
          save    = color => fs.writeFileSync(css, `body {color: ${color}}`),
          shows   = color => Promise.all(windows.map(page => expect(page.locator('body')).toHaveCSS('color', color)));

    let streams = 0;

    fs.mkdirSync(path.dirname(css), {recursive: true});
    fs.writeFileSync(path.join(root, PAGE), '<!doctype html><link rel="stylesheet" href="app.css"><body>Demo</body>');
    save('rgb(1, 1, 1)');

    const server = createFileServer({root, freshness: {onListening() {}, onRequest() {}}, autoRefresh: {debounceMs: 25}});

    server.on('request', ({url}) => url === DEV_RELOAD_PATH && streams++);

    try {
        const base = `http://localhost:${await listen(server, {port: 0, strict: true})}`;

        while (windows.length < CONNECTIONS + 2) {
            const page = await context.newPage();

            await page.goto(base + PAGE, {timeout: 10000});
            windows.push(page)
        }

        await expect.poll(() => streams).toBe(1);
        save('rgb(2, 2, 2)');
        await shows('rgb(2, 2, 2)');

        // The first window has opened the stream
        await windows.shift().close();
        await expect.poll(() => streams).toBe(2);
        save('rgb(3, 3, 3)');
        await shows('rgb(3, 3, 3)')
    } finally {
        server.closeAllConnections();
        server.close();
        fs.rmSync(root, {force: true, recursive: true})
    }
});
