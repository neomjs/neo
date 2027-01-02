import {test, expect}        from '@playwright/test';
import {execFileSync, spawn} from 'node:child_process';
import fs                    from 'node:fs';
import http                  from 'node:http';
import net                   from 'node:net';
import os                    from 'node:os';
import path                  from 'node:path';
import {fileURLToPath}       from 'node:url';

import {
    contentType,
    createFileServer,
    DEV_RELOAD_CLIENT_PATH,
    DEV_RELOAD_PATH,
    devReloadClient,
    isAllowedHost,
    listen,
    listLanUrls,
    main,
    openBrowser,
    parseOptions,
    run
} from '../../../../../buildScripts/util/fileServer.mjs';

const SCRIPT = fileURLToPath(new URL('../../../../../buildScripts/util/fileServer.mjs', import.meta.url));

test.describe('fileServer pathname mounts', () => {
    let root, server, base;
    const quiet = {onListening() {}, onRequest() {}},
          write = (file, content) => {
              fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
              fs.writeFileSync(path.join(root, file), typeof content === 'string' ? content : JSON.stringify(content))
          };

    test.beforeAll(async () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-spa-server-'));
        write('package.json', {neo: {spaRoot: 'apps/portal'}});
        for (const folder of ['apps/route', 'apps/portal', 'dist/production/apps/route']) {
            write(`${folder}/neo-config.json`, {routerMode: 'pathname', routerIgnorePaths: ['/examples/tree/']});
            write(`${folder}/index.html`, `<!doctype html><head><base href="/${folder}/"></head><title>${folder}</title>`)
        }
        write('apps/hash/neo-config.json', {routerMode: 'hash'});
        write('apps/hash/index.html', '<title>hash</title>');
        write('docs/neo-config.json', {appPath: 'docs/app.mjs'});
        write('docs/index.html', '<title>standalone-docs</title>');
        write('docs/Neo.real.Css', 'a file');
        write('examples/charts/neo-config.json', {appPath: 'examples/charts/app.mjs'});
        write('examples/charts/index.html', '<title>standalone-charts</title>');
        write('examples/dialog/neo-config.json', {appPath: 'examples/dialog/app.mjs'});
        write('examples/dialog/index.html', '<title>standalone-dialog</title>');
        write('apps/route/data.json', '{"real":true}');
        write('apps/route/license', 'physical extensionless file');
        write('examples/tree/item.txt', 'tree');
        write('.env', 'secret');
        server = createFileServer({root, freshness: quiet});
        base = `http://localhost:${await listen(server, {port: 0, strict: true})}`
    });
    test.afterAll(() => {
        server.closeAllConnections(); server.close();
        fs.rmSync(root, {recursive: true, force: true})
    });

    test('GET and HEAD deep routes serve the nearest pathname shell, including dist mounts', async () => {
        for (const mount of ['/apps/route', '/dist/production/apps/route']) {
            const response = await fetch(`${base}${mount}/users/42?view=compact`),
                  head     = await fetch(`${base}${mount}/users/42`, {method: 'HEAD'});
            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toMatch(/^text\/html/);
            expect(await response.text()).toContain(`<title>${mount.slice(1)}</title>`);
            expect(head.status).toBe(200);
            expect(await head.text()).toBe('')
        }
    });

    test('real files win and missing static assets never become HTML', async () => {
        expect(await (await fetch(`${base}/apps/route/license`)).text()).toBe('physical extensionless file');
        expect(await (await fetch(`${base}/apps/route/data.json`)).json()).toEqual({real: true});
        for (const file of ['Missing.mjs', 'Missing.CSS', 'photo.avif', 'archive.zip']) {
            expect((await fetch(`${base}/apps/route/${file}`)).status, file).toBe(404)
        }
        expect((await fetch(`${base}/.env`)).status).toBe(404);
        expect(await rawStatus(base, '/apps/route/%2e%2e/%2e%2e/.env')).toBe(404)
    });

    test('root app aliases redirect with 307 before the physical index can be served, preserving search', async () => {
        for (const alias of ['/apps/portal', '/apps/portal/', '/apps/portal/index.html']) {
            const response = await fetch(`${base}${alias}?view=compact`, {redirect: 'manual'});
            expect(response.status, alias).toBe(307);
            expect(response.headers.get('location')).toBe('/?view=compact')
        }
        expect(await (await fetch(`${base}/learn/Introduction`)).text()).toContain('<title>apps/portal</title>');
        expect(await (await fetch(`${base}/`)).text()).toContain('<title>apps/portal</title>')
    });

    test('classifies the raw path before trimming slashes and keeps ignored directories and non-catalog standalone demos static', async () => {
        write('apps/portal/neo-config.json', {
            routerMode       : 'pathname',
            routerIgnorePaths: ['^/examples/(?:[^/]+/|(?!(?:charts|dialogs|tree)$)[^/]+$)', '^/docs/', '!^/docs/Neo\\.']
        });
        const later = new Date(Date.now() + 500);
        fs.utimesSync(path.join(root, 'apps/portal/neo-config.json'), later, later);

        const ignored          = await fetch(`${base}/examples/tree/`),
              managed          = await fetch(`${base}/examples/tree`, {redirect: 'manual'}),
              portalCharts     = await fetch(`${base}/examples/charts`, {redirect: 'manual'}),
              standaloneCharts = await fetch(`${base}/examples/charts/`, {redirect: 'manual'}),
              missingCharts    = await fetch(`${base}/examples/charts/missing`),
              portalDialogs    = await fetch(`${base}/examples/dialogs`, {redirect: 'manual'}),
              dialogRedirect   = await fetch(`${base}/examples/dialog?theme=dark`, {redirect: 'manual'}),
              standaloneDialog = await fetch(`${base}/examples/dialog/?theme=dark`, {redirect: 'manual'}),
              portalDocs       = await fetch(`${base}/docs`, {redirect: 'manual'}),
              standaloneDocs   = await fetch(`${base}/docs/`, {redirect: 'manual'}),
              missingDocs      = await fetch(`${base}/docs/missing`),
              canonical        = await fetch(`${base}/apps/route/users/42/?x=1`, {redirect: 'manual'});
        expect(await ignored.text()).toContain('item.txt');
        expect(await managed.text()).toContain('<title>apps/portal</title>');
        expect(portalCharts.status).toBe(200);
        expect(await portalCharts.text()).toContain('<title>apps/portal</title>');
        expect(standaloneCharts.status).toBe(200);
        expect(await standaloneCharts.text()).toContain('<title>standalone-charts</title>');
        expect(missingCharts.status).toBe(404);
        expect(portalDialogs.status).toBe(200);
        expect(await portalDialogs.text()).toContain('<title>apps/portal</title>');
        expect(dialogRedirect.status).toBe(301);
        expect(dialogRedirect.headers.get('location')).toBe('/examples/dialog/?theme=dark');
        expect(standaloneDialog.status).toBe(200);
        expect(await standaloneDialog.text()).toContain('<title>standalone-dialog</title>');
        expect(portalDocs.status).toBe(200);
        expect(await portalDocs.text()).toContain('<title>apps/portal</title>');
        expect(standaloneDocs.status).toBe(200);
        expect(await standaloneDocs.text()).toContain('<title>standalone-docs</title>');
        expect(missingDocs.status).toBe(404);

        // The root app names some paths inside the folder of the standalone app as its own, whatever they end with
        for (const route of ['/docs/Neo.grid.Container', '/docs/Neo.util.Css', '/docs/Neo.util.Json/static/%3C%3D']) {
            const page     = await fetch(`${base}${route}?inherited=0`, {redirect: 'manual'}),
                  redirect = await fetch(`${base}${route}/?inherited=0`, {redirect: 'manual'});

            expect(page.status, route).toBe(200);
            expect(await page.text(), route).toContain('<title>apps/portal</title>');
            expect(redirect.status, route).toBe(307);
            expect(redirect.headers.get('location')).toBe(`${route}?inherited=0`)
        }

        expect(await (await fetch(`${base}/docs/Neo.real.Css`)).text()).toBe('a file');
        expect((await fetch(`${base}/docs/missing.css`)).status).toBe(404);
        expect((await fetch(`${base}/favicon.ICO`)).status).toBe(404);

        expect(canonical.status).toBe(307);
        expect(canonical.headers.get('location')).toBe('/apps/route/users/42?x=1')
    });

    test('hash-mode spaRoot serves index.html at /, 307-redirects aliases preserving #/x to /#/x, and keeps deep paths 404', async () => {
        write('apps/hashroot/neo-config.json', {appPath: 'apps/hashroot/app.mjs', mainPath: './main.mjs'});
        write('apps/hashroot/app.mjs', 'export const booted = true;');
        write('apps/hashroot/index.html', '<!doctype html><head><base href="/apps/hashroot/"></head><title>hashroot</title>');

        const isolated = createFileServer({root, spaRoot: 'apps/hashroot', freshness: quiet}),
              url      = `http://localhost:${await listen(isolated, {port: 0, strict: true})}`;
        try {
            const rootGet  = await fetch(url + '/'),
                  rootHead = await fetch(url + '/', {method: 'HEAD'}),
                  rootHtml = await rootGet.text();
            expect(rootGet.status).toBe(200);
            expect(rootHtml).toContain('<title>hashroot</title>');
            expect(rootHead.status).toBe(200);
            expect(await rootHead.text()).toBe('');

            for (const alias of ['/apps/hashroot', '/apps/hashroot/', '/apps/hashroot/index.html']) {
                const redirect = await fetch(`${url}${alias}?theme=dark`, {redirect: 'manual'});
                expect(redirect.status, alias).toBe(307);
                expect(redirect.headers.get('location')).toBe('/?theme=dark')
            }

            // Simulate browser navigation to /apps/hashroot/index.html#/x: HTTP 307 -> /, fragment preserved as /#/x,
            // and MicroLoader resolves ./neo-config.json + appPath via <base href="/apps/hashroot/">.
            const initial = new URL(`${url}/apps/hashroot/index.html#/x`),
                  hop     = await fetch(initial, {redirect: 'manual'}),
                  landed  = new URL(hop.headers.get('location'), initial);
            landed.hash        = initial.hash;
            const landedDoc    = await (await fetch(landed)).text(),
                  baseHref     = landedDoc.match(/<base\s+href="([^"]+)"/i)?.[1],
                  documentBase = new URL(baseHref, landed),
                  bootConfig   = await (await fetch(new URL('./neo-config.json', documentBase))).json(),
                  bootModule   = await (await fetch(new URL(bootConfig.appPath, landed.origin))).text();

            expect(hop.status).toBe(307);
            expect(landed.pathname + landed.hash).toBe('/#/x');
            expect(landedDoc).toContain('<title>hashroot</title>');
            expect(bootConfig.appPath).toBe('apps/hashroot/app.mjs');
            expect(bootModule).toContain('export const booted = true;');
            expect((await fetch(url + '/x')).status).toBe(404);
            expect(await (await fetch(url + '/examples/tree/')).text()).toContain('item.txt')
        } finally {
            isolated.closeAllConnections();
            isolated.close()
        }
    });

    test('prints one startup warning naming <spaRoot>/index.html when <base href> is missing, and none when present', async () => {
        write('apps/nobase/neo-config.json', {appPath: 'apps/nobase/app.mjs'});
        write('apps/nobase/index.html', '<!doctype html><!-- <base href="/apps/nobase/"> --><title>nobase</title>');

        const warnings     = [],
              originalWarn = console.warn;
        console.warn = (...args) => warnings.push(args.join(' '));
        let missingServer, validServer;
        try {
            missingServer = createFileServer({root, spaRoot: 'apps/nobase', freshness: quiet});
            await listen(missingServer, {port: 0, strict: true});
            expect(warnings).toHaveLength(1);
            expect(warnings[0]).toContain('apps/nobase/index.html');
            expect(warnings[0]).toContain('<base href="/apps/nobase/">');

            warnings.length = 0;
            validServer = createFileServer({root, spaRoot: 'apps/portal', freshness: quiet});
            await listen(validServer, {port: 0, strict: true});
            expect(warnings).toEqual([])
        } finally {
            console.warn = originalWarn;
            missingServer?.closeAllConnections(); missingServer?.close();
            validServer?.closeAllConnections(); validServer?.close()
        }
    });

    test('fallback retains native range, validator, method and Host behavior', async () => {
        const first  = await fetch(`${base}/apps/route/home`),
              tag    = first.headers.get('etag'),
              range  = await fetch(`${base}/apps/route/home`, {headers: {Range: 'bytes=0-8'}}),
              cached = await fetch(`${base}/apps/route/home`, {headers: {'If-None-Match': tag}});
        expect(range.status).toBe(206);
        expect(await range.text()).toBe('<!doctype');
        expect(cached.status).toBe(304);
        expect((await fetch(`${base}/apps/route/home`, {method: 'POST'})).status).toBe(405);
        expect(await rawStatus(base, '/apps/route/home', 'rebind.example')).toBe(403)
    });

    test('no-spa-root disables only the root mount; hash apps never gain a fallback', async () => {
        const isolated = createFileServer({root, spaRoot: false, freshness: quiet}),
              url      = `http://localhost:${await listen(isolated, {port: 0, strict: true})}`;
        try {
            expect(await (await fetch(url + '/')).text()).toContain('<h1>/</h1>');
            expect((await fetch(url + '/apps/hash/missing')).status).toBe(404);
            expect((await fetch(url + '/apps/route/users/42')).status).toBe(200)
        } finally {isolated.closeAllConnections(); isolated.close()}
    });

    test('config edits invalidate cached router mode and ignore paths', async () => {
        const file     = 'apps/route/neo-config.json', target = path.join(root, file),
              original = fs.readFileSync(target, 'utf8');
        try {
            write(file, {routerMode: 'hash'});
            const later = new Date(Date.now() + 1000);
            fs.utimesSync(target, later, later);
            const isolated = createFileServer({root, spaRoot: false, freshness: quiet}),
                  url      = `http://localhost:${await listen(isolated, {port: 0, strict: true})}`;
            try {
                expect((await fetch(url + '/apps/route/home')).status).toBe(404);
                write(file, {routerMode: 'pathname', routerIgnorePaths: ['/blocked/']});
                fs.utimesSync(target, new Date(+later + 1000), new Date(+later + 1000));
                expect((await fetch(url + '/apps/route/home')).status).toBe(200);
                expect((await fetch(url + '/apps/route/blocked/item')).status).toBe(404)
            } finally {isolated.closeAllConnections(); isolated.close()}
        } finally {write(file, original)}
    });

    test('CLI overrides the manifest and no-spa-root preserves the directory listing', async () => {
        const argv = (...args) => ['node', SCRIPT, '--port', '0', '--no-open', ...args];
        expect(parseOptions(argv('--spa-root', 'apps/route'), {}).spaRoot).toBe('apps/route');
        expect(parseOptions(argv('--spa-root', 'apps/route', '--no-spa-root'), {}).spaRoot).toBe(false);
        for (const flags of [['--spa-root', 'apps/route'], ['--no-spa-root']]) {
            const active = await main({argv: argv(...flags), root, env: {}});
            try {
                const response = await fetch(`http://localhost:${active.address().port}/`), text = await response.text();
                expect(text).toContain(flags[0] === '--spa-root' ? '<title>apps/route</title>' : '<h1>/</h1>')
            } finally {active.closeAllConnections(); active.close()}
        }
    });
});

/**
 * @summary Resolves a port nothing listens on.
 * @returns {Promise<Number>}
 */
const freePort = () => new Promise(resolve => {
    const probe = net.createServer().listen(0, () => {
        const {port} = probe.address();
        probe.close(() => resolve(port))
    })
});

/**
 * @summary Requests a raw path, which `fetch` would normalize first, optionally under another `Host`.
 * @param {String} base
 * @param {String} rawPath
 * @param {String} [host]
 * @returns {Promise<Number>} The status code.
 */
const rawStatus = (base, rawPath, host) => new Promise((resolve, reject) => {
    http.get(base + rawPath, host ? {headers: {host}} : {}, response => {
        response.resume();
        resolve(response.statusCode)
    }).on('error', reject)
});

/**
 * @summary Pins the development server behind `npm run server-start`: what it serves, what it refuses,
 * and how it reads its port and browser flags.
 */
test.describe('buildScripts/util/fileServer (#21215)', () => {
    const createFreshness = () => ({
        listening: 0,
        requests : [],
        onListening() {this.listening++},
        onRequest(pathname) {this.requests.push(pathname)}
    });

    let base, freshness, root, server;

    test.beforeAll(async () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-file-server-'));

        const write = (file, content) => {
            fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
            fs.writeFileSync(path.join(root, file), content)
        };

        write('app/index.html', '<!doctype html><title>app</title>');
        write('listed/a.mjs', 'export default 1;');
        write('listed/sub dir/b.txt', 'b');
        write('listed/.hidden', 'secret');
        write('module.wasm', Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
        write('range.txt', '0123456789');
        write('.git/config', 'secret');
        write('.env', 'TOKEN=secret');
        write('.github/RELEASE_NOTES/v14.0.0.md', '# 14.0.0');
        write('.github/RELEASE_NOTES/.draft.md', 'draft');

        // Playwright can run this hook again in a worker reused for another test group.
        freshness = createFreshness();
        server    = createFileServer({root, freshness});
        base      = `http://localhost:${await listen(server, {port: 0, strict: true})}`
    });

    test.afterAll(() => {
        server.closeAllConnections();
        server.close();
        fs.rmSync(root, {force: true, recursive: true})
    });

    test('serves modules and wasm with their MIME types', async () => {
        const module = await fetch(`${base}/listed/a.mjs`),
              wasm   = await fetch(`${base}/module.wasm`);

        expect(module.status).toBe(200);
        expect(module.headers.get('content-type')).toMatch(/^text\/javascript/);
        expect(await module.text()).toBe('export default 1;');
        expect(wasm.headers.get('content-type')).toBe('application/wasm')
    });

    test('answers a range with 206, a suffix range from the end, and an unsatisfiable one with 416', async () => {
        const range  = await fetch(`${base}/range.txt`, {headers: {Range: 'bytes=2-5'}}),
              suffix = await fetch(`${base}/range.txt`, {headers: {Range: 'bytes=-3'}}),
              beyond = await fetch(`${base}/range.txt`, {headers: {Range: 'bytes=20-'}});

        expect(range.status).toBe(206);
        expect(range.headers.get('content-range')).toBe('bytes 2-5/10');
        expect(await range.text()).toBe('2345');
        expect(await suffix.text()).toBe('789');
        expect(beyond.status).toBe(416);
        expect(beyond.headers.get('content-range')).toBe('bytes */10')
    });

    test('revalidates: If-None-Match by weak comparison or *, else If-Modified-Since', async () => {
        const first    = await fetch(`${base}/range.txt`),
              etag     = first.headers.get('etag'),
              modified = first.headers.get('last-modified'),
              earlier  = new Date(Date.parse(modified) - 60000).toUTCString(),
              status   = async headers => (await fetch(`${base}/range.txt`, {headers})).status;

        expect(first.headers.get('cache-control')).toBe('no-cache');
        expect(await status({'If-None-Match': etag})).toBe(304);
        expect(await status({'If-None-Match': `"other", ${etag.slice(2)}`})).toBe(304);
        expect(await status({'If-None-Match': '*'})).toBe(304);
        expect(await status({'If-Modified-Since': modified})).toBe(304);
        expect(await status({'If-Modified-Since': earlier})).toBe(200);
        expect(await status({'If-Modified-Since': 'not a date'})).toBe(200);
        // If-None-Match decides alone: a date that would answer 304 does not count beside a tag that does not match
        expect(await status({'If-None-Match': '"other"', 'If-Modified-Since': modified})).toBe(200)
    });

    test('a range under If-Range answers the whole current file: no validator of this server is strong', async () => {
        const file   = path.join(root, 'resume.txt'),
              time   = new Date('2026-01-01T00:00:00Z'),
              resume = headers => fetch(`${base}/resume.txt`, {headers: {Range: 'bytes=2-', ...headers}}),
              write  = content => {fs.writeFileSync(file, content); fs.utimesSync(file, time, time)};

        write('abcdefghij');

        const held = await fetch(`${base}/resume.txt`);

        // A second revision of the same size and time carries the same tag and the same date
        write('ABCDEFGHIJ');

        for (const ifRange of [held.headers.get('etag'), held.headers.get('last-modified')]) {
            const response = await resume({'If-Range': ifRange});

            expect(response.status, ifRange).toBe(200);
            expect(await response.text()).toBe('ABCDEFGHIJ')
        }

        expect((await resume()).status).toBe(206)
    });

    test('a client that leaves mid-transfer closes the file the server was reading', async () => {
        const {createReadStream} = fs,
              opened             = [],
              size               = 32 * 1024 * 1024;

        fs.writeFileSync(path.join(root, 'large.bin'), Buffer.alloc(size));
        fs.createReadStream = (...args) => {
            const stream = createReadStream(...args);
            opened.push(stream);
            return stream
        };

        try {
            await new Promise((resolve, reject) => {
                const request = http.get(`${base}/large.bin`, response => {
                    response.once('data', () => {
                        request.destroy();
                        resolve()
                    })
                });

                request.on('error', error => error.code !== 'ECONNRESET' && reject(error))
            });

            const [stream] = opened;

            expect(stream.bytesRead, 'the client left before the file was read').toBeLessThan(size);

            await new Promise((resolve, reject) => {
                if (stream.closed) return resolve();

                const timer = setTimeout(() => reject(new Error('the file stream is still open')), 2000);

                stream.once('close', () => {
                    clearTimeout(timer);
                    resolve()
                })
            });

            expect(stream.destroyed).toBe(true)
        } finally {
            fs.createReadStream = createReadStream
        }
    });

    test('a client that has already left opens no file', async () => {
        const {createReadStream} = fs,
              opened             = [],
              leave              = request => request.destroy();

        fs.writeFileSync(path.join(root, 'gone.txt'), 'gone');
        fs.createReadStream = (...args) => {
            const stream = createReadStream(...args);
            opened.push(stream);
            return stream
        };
        server.prependListener('request', leave);

        try {
            await new Promise(resolve => {
                http.get(`${base}/gone.txt`).on('error', resolve)
            });
            await new Promise(resolve => setTimeout(resolve, 300));

            expect(opened, 'no file stream was opened for the departed client').toEqual([])
        } finally {
            server.removeListener('request', leave);
            fs.createReadStream = createReadStream
        }
    });

    test('a directory answers with its index.html, or else a listing; without its slash it redirects', async () => {
        const redirect = await fetch(`${base}/app?x=1`, {redirect: 'manual'}),
              index    = await fetch(`${base}/app/`),
              listing  = await (await fetch(`${base}/listed/`)).text();

        expect(redirect.status).toBe(301);
        expect(redirect.headers.get('location')).toBe('/app/?x=1');
        expect(await index.text()).toContain('<title>app</title>');
        expect(listing).toContain('href="a.mjs"');
        expect(listing).toContain('href="sub%20dir/"');
        expect(listing).toContain('href="../"');
        expect(listing).not.toContain('.hidden')
    });

    test('serves the release notes at their own path and no other dot-path', async () => {
        const notes = await fetch(`${base}/.github/RELEASE_NOTES/v14.0.0.md`);

        expect(notes.status).toBe(200);
        expect(await notes.text()).toBe('# 14.0.0');

        for (const closed of ['/.github/RELEASE_NOTES/.draft.md', '/.git/config', '/.env', '/listed/.hidden']) {
            expect((await fetch(base + closed)).status, closed).toBe(404)
        }

        expect(await rawStatus(base, '/..%2f..%2fetc%2fpasswd')).toBe(404);
        expect(await rawStatus(base, '/listed/%2e%2e/%2e%2e/etc/passwd')).toBe(404)
    });

    test('answers an IP, localhost or *.localhost, and refuses any other Host with 403', async () => {
        const port = new URL(base).port;

        expect(await rawStatus(base, '/range.txt', 'rebind.example')).toBe(403);
        expect(await rawStatus(base, '/range.txt', `rebind.example:${port}`)).toBe(403);

        for (const host of [`localhost:${port}`, 'app.localhost', `127.0.0.1:${port}`, `[::1]:${port}`, '192.168.1.20']) {
            expect(await rawStatus(base, '/range.txt', host), host).toBe(200)
        }

        expect(isAllowedHost('LOCALHOST')).toBe(true);
        expect(isAllowedHost('localhost.example')).toBe(false);
        expect(isAllowedHost('')).toBe(false)
    });

    test('every extension the served tree holds, tracked or built, has a type of its own', () => {
        // Derived from the tree, never from the table it checks: a file type the repository adds
        // tomorrow reds here until it is mapped. Dot-paths are never served; extensionless files
        // (licenses) have no extension to map.
        const engineRoot = fileURLToPath(new URL('../../../../../', import.meta.url)),
              tracked    = execFileSync('git', ['ls-files'], {cwd: engineRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024}).split('\n'),
              dist       = path.join(engineRoot, 'dist'),
              built      = fs.existsSync(dist) ? fs.readdirSync(dist, {recursive: true, withFileTypes: true})
                  .filter(entry => entry.isFile())
                  .map(entry => path.relative(dist, path.join(entry.parentPath, entry.name))) : [],
              extensions = new Set([...tracked, ...built]
                  .filter(file => file && !/(^|[\\/])\./.test(file))
                  .map(file => path.extname(file).toLowerCase())
                  .filter(Boolean));

        expect(extensions.size).toBeGreaterThan(10);

        for (const extension of extensions) {
            expect(contentType(`file${extension}`), extension).not.toBe('application/octet-stream')
        }
    });

    test('answers GET and HEAD only', async () => {
        const post = await fetch(`${base}/range.txt`, {method: 'POST'}),
              head = await fetch(`${base}/range.txt`, {method: 'HEAD'});

        expect(post.status).toBe(405);
        expect(post.headers.get('allow')).toBe('GET, HEAD');
        expect(head.status).toBe(200);
        expect(head.headers.get('content-length')).toBe('10');
        expect(await head.text()).toBe('')
    });

    test('starts the freshness check on listening and hands it every request path', async () => {
        await fetch(`${base}/dist/development/css/src/Global.css?theme=dark`);

        expect(freshness.listening).toBe(1);
        expect(freshness.requests).toContain('/dist/development/css/src/Global.css')
    });

    test('a taken port fails when it was asked for, and is skipped when it was not', async () => {
        const blocker = net.createServer(),
              taken   = await new Promise(resolve => blocker.listen(0, () => resolve(blocker.address().port))),
              strict  = createFileServer({root, freshness: createFreshness()}),
              lenient = createFileServer({root, freshness: createFreshness()});

        try {
            await expect(listen(strict, {port: taken, strict: true})).rejects.toMatchObject({code: 'EADDRINUSE'});
            expect(await listen(lenient, {port: taken})).toBeGreaterThan(taken)
        } finally {
            lenient.close();
            blocker.close()
        }
    });

    test('a taken port the command line asked for fails with a hint on --port and automatic selection (#23854)', async () => {
        const blocker       = net.createServer(),
              taken         = await new Promise(resolve => blocker.listen(0, () => resolve(blocker.address().port))),
              errors        = [],
              exits         = [],
              originalError = console.error,
              originalExit  = process.exit;

        console.error = (...args) => errors.push(args.join(' '));
        process.exit  = code => exits.push(code);

        try {
            await run({argv: ['node', SCRIPT, '--port', String(taken), '--no-open']})
        } finally {
            console.error = originalError;
            process.exit  = originalExit;
            blocker.close()
        }

        expect(exits).toEqual([1]);
        expect(errors).toEqual([
            `[file-server] port ${taken} is taken: pass --port <n> to use another, or omit --port and PORT to take the next free one`
        ])
    });

    test('lists one URL per non-internal IPv4 address, for a phone on the LAN (#23854)', () => {
        const interfaces = {
            lo    : [{address: '127.0.0.1', family: 'IPv4', internal: true}, {address: '::1', family: 'IPv6', internal: true}],
            eth0  : [{address: '192.168.1.20', family: 'IPv4', internal: false}, {address: 'fe80::1', family: 'IPv6', internal: false}],
            wlan0 : [{address: '10.0.0.7', family: 'IPv4', internal: false}],
            docker: []
        };

        expect(listLanUrls(8080, interfaces)).toEqual(['http://192.168.1.20:8080/', 'http://10.0.0.7:8080/']);
        expect(listLanUrls(8080, {lo: interfaces.lo})).toEqual([]);
        expect(listLanUrls(8080, {})).toEqual([])
    });

    test('main prints the LAN URLs right after the localhost line, and no LAN line without them (#23854)', async () => {
        const originalLog        = console.log,
              originalInterfaces = os.networkInterfaces,
              start              = async interfaces => {
                  const port = await freePort(),
                        logs = [];

                  console.log          = (...args) => logs.push(args.join(' '));
                  os.networkInterfaces = () => interfaces;

                  try {
                      (await main({argv: ['node', SCRIPT, '--port', String(port), '--no-open'], env: {}, root})).close()
                  } finally {
                      console.log          = originalLog;
                      os.networkInterfaces = originalInterfaces
                  }

                  return {logs, port}
              };

        const lan     = await start({eth0: [{address: '192.168.1.20', family: 'IPv4', internal: false}], wlan0: [{address: '10.0.0.7', family: 'IPv4', internal: false}]}),
              offline = await start({lo: [{address: '127.0.0.1', family: 'IPv4', internal: true}]});

        expect(lan.logs).toEqual([
            `[file-server] serving ${root} at http://localhost:${lan.port}/`,
            `[file-server] on your network: http://192.168.1.20:${lan.port}/, http://10.0.0.7:${lan.port}/`
        ]);
        expect(offline.logs).toEqual([`[file-server] serving ${root} at http://localhost:${offline.port}/`])
    });

    test('main serves localhost when os.networkInterfaces throws (#24325)', async () => {
        const originalLog        = console.log,
              originalInterfaces = os.networkInterfaces,
              port               = await freePort(),
              logs               = [];
        let server;

        console.log          = (...args) => logs.push(args.join(' '));
        os.networkInterfaces = () => {
            throw new Error('uv_interface_addresses returned Unknown system error 1')
        };

        try {
            server = await main({argv: ['node', SCRIPT, '--port', String(port), '--no-open'], env: {}, root});
            const response = await fetch(`http://localhost:${port}/range.txt`);
            expect(response.status).toBe(200)
        } finally {
            server?.closeAllConnections?.();
            server?.close?.();
            console.log          = originalLog;
            os.networkInterfaces = originalInterfaces
        }

        expect(logs).toEqual([`[file-server] serving ${root} at http://localhost:${port}/`])
    });

    test('reads --port, then PORT, then 8080; the last open flag wins', () => {
        const argv = (...args) => ['node', SCRIPT, ...args];

        expect(parseOptions(argv('--port', '4321'), {PORT: '4400'})).toEqual({open: undefined, port: 4321, strict: true});
        expect(parseOptions(argv(), {PORT: '4400'})).toMatchObject({port: 4400, strict: true});
        expect(parseOptions(argv(), {})).toMatchObject({port: 8080, strict: false});
        expect(parseOptions(argv('--open', '--port', '1', '--no-open'), {}).open).toBe(false);
        expect(parseOptions(argv('--open', '--open', 'apps/portal/'), {}).open).toBe('apps/portal/');
        expect(() => parseOptions(argv('--port', 'x'), {})).toThrow('invalid port: x')
    });

    test('opens the browser with the platform opener, without waiting for it', () => {
        const calls = [],
              run   = (command, args, options) => {
                  calls.push([command, args, options.detached]);
                  return {on() {}, unref() {}}
              };

        openBrowser('http://localhost:1/a/', {platform: 'darwin', run});
        openBrowser('http://localhost:1/a/', {platform: 'linux',  run});
        openBrowser('http://localhost:1/a/', {platform: 'win32',  run});

        expect(calls).toEqual([
            ['open',     ['http://localhost:1/a/'], true],
            ['xdg-open', ['http://localhost:1/a/'], true],
            ['cmd',      ['/c', 'start', '""', '"http://localhost:1/a/"'], true]
        ])
    });

    test('--open <path> opens that path under the served root, and --open alone the root', async () => {
        for (const [open, expected] of [[['--open', 'apps/portal/'], 'apps/portal/'], [['--open', './app/'], 'app/'], [['--open'], '']]) {
            const port   = await freePort(),
                  opened = [],
                  served = await main({argv: ['node', SCRIPT, '--port', String(port), ...open], env: {}, root, opener: url => opened.push(url)});

            served.close();
            expect(opened).toEqual([`http://localhost:${port}/${expected}`])
        }
    });

    test('a workspace script\'s open path is a default the command line overrides', async () => {
        for (const [flags, expected] of [[[], 'app/'], [['--no-open'], null], [['--open', 'other/'], 'other/']]) {
            const port   = await freePort(),
                  opened = [],
                  served = await run({argv: ['node', SCRIPT, '--port', String(port), ...flags], open: 'app/', opener: url => opened.push(url)});

            served.close();
            expect(opened).toEqual(expected === null ? [] : [`http://localhost:${port}/${expected}`])
        }
    });

    for (const [flag, args, env] of [['--port', port => ['--port', String(port)], () => ({})], ['PORT', () => [], port => ({PORT: String(port)})]]) {
        test(`the script listens on the port ${flag} names`, async () => {
            const port  = await freePort(),
                  child = spawn(process.execPath, [SCRIPT, ...args(port), '--no-open'], {cwd: root, env: {...process.env, ...env(port)}});

            try {
                await new Promise((resolve, reject) => {
                    child.stdout.on('data', chunk => String(chunk).includes(`localhost:${port}/`) && resolve());
                    child.on('exit', code => reject(new Error(`exited with ${code}`)))
                });

                expect((await fetch(`http://localhost:${port}/range.txt`)).status).toBe(200)
            } finally {
                child.kill()
            }
        })
    }
});

/**
 * @summary Pins a phone session: served pages carry the gesture recorder, and only a page of this
 * server appends a trace, to a file outside the served root.
 */
test.describe('fileServer --record-gestures (#22869)', () => {
    const quiet = {onListening() {}, onRequest() {}};

    let base, outside, root, server, traceFile;

    const post = (body, origin = base) => fetch(`${base}/__gesture-traces`, {
        body, headers: {'Content-Type': 'application/json', ...(origin ? {Origin: origin} : {})}, method: 'POST'
    });

    test.beforeAll(async () => {
        root      = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-record-root-'));
        outside   = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-record-traces-'));
        traceFile = path.join(outside, 'traces.ndjson');

        fs.writeFileSync(path.join(root, 'index.html'), '<!DOCTYPE html>\n<html><head><title>page</title></head></html>');
        fs.writeFileSync(path.join(root, 'bare.html'), '<p>bare</p>');
        fs.writeFileSync(path.join(root, 'plain.txt'), 'plain');

        server = createFileServer({root, freshness: quiet, gestureTraces: traceFile});
        base   = `http://localhost:${await listen(server, {port: 0, strict: true})}`
    });

    test.afterAll(() => {
        server.closeAllConnections();
        server.close();
        fs.rmSync(root, {force: true, recursive: true});
        fs.rmSync(outside, {force: true, recursive: true})
    });

    test('inlines the recorder right after the doctype of every page, and into no other file', async () => {
        for (const pathname of ['/', '/index.html']) {
            const response = await fetch(base + pathname),
                  html     = await response.text();

            expect(html.startsWith('<!DOCTYPE html><script>(function recordGestures('), pathname).toBe(true);
            expect(html).toContain('({"sink":"/__gesture-traces"})</script>\n<html><head><title>page</title></head></html>');
            expect(response.headers.get('cache-control')).toBe('no-store');
            expect(Number(response.headers.get('content-length'))).toBe(Buffer.byteLength(html))
        }

        const head = await fetch(`${base}/index.html`, {method: 'HEAD'});

        expect(Number(head.headers.get('content-length'))).toBeGreaterThan(3000);
        expect(await head.text()).toBe('');
        expect((await (await fetch(`${base}/bare.html`)).text()).startsWith('<script>(function recordGestures(')).toBe(true);
        expect(await (await fetch(`${base}/plain.txt`)).text()).toBe('plain')
    });

    test('appends each trace a page of this server POSTs as one JSON line', async () => {
        const trace = {page: '/', target: 'stage', size: {width: 9, height: 9}, frames: [{t: 0, contacts: [{id: 'A', state: 'down', x: 1, y: 2}]}]};

        expect((await post(JSON.stringify(trace))).status).toBe(204);
        expect((await post(JSON.stringify({...trace, target: 'body'}))).status).toBe(204);
        expect(fs.readFileSync(traceFile, 'utf8').split('\n')).toEqual([JSON.stringify(trace), JSON.stringify({...trace, target: 'body'}), ''])
    });

    test('refuses another origin, an oversized or malformed trace, and any trace while not recording', async () => {
        const before = fs.existsSync(traceFile) ? fs.readFileSync(traceFile, 'utf8') : '',
              frames = JSON.stringify({target: 'stage', frames: []});

        expect((await post(frames, 'http://rebind.example')).status).toBe(403);
        expect((await post(frames, null)).status).toBe(403);
        expect((await post(JSON.stringify({target: 'stage', frames: [], pad: 'x'.repeat(1024 * 1024)}))).status).toBe(413);
        expect((await post('not json')).status).toBe(400);
        expect((await post(JSON.stringify({frames: []}))).status).toBe(400);
        expect(fs.existsSync(traceFile) ? fs.readFileSync(traceFile, 'utf8') : '').toBe(before);

        const plain     = createFileServer({root, freshness: quiet}),
              plainBase = `http://localhost:${await listen(plain, {port: 0, strict: true})}`;

        try {
            const response = await fetch(`${plainBase}/__gesture-traces`, {body: frames, headers: {Origin: plainBase}, method: 'POST'});

            expect(response.status).toBe(405);
            expect(await (await fetch(`${plainBase}/index.html`)).text()).not.toContain('recordGestures')
        } finally {
            plain.closeAllConnections();
            plain.close()
        }
    });

    test('a trace file inside the served root fails at start; the flag reads into gestureTraces', () => {
        const alias = path.join(outside, 'alias');

        // A link that spells the root another way, and the filesystem root, which holds every path.
        fs.rmSync(alias, {force: true});
        fs.symlinkSync(root, alias);

        for (const [served, inside] of [[root, root], [root, path.join(root, 'traces.ndjson')], [root, path.join(alias, 'traces.ndjson')], [path.parse(root).root, traceFile]]) {
            expect(() => createFileServer({root: served, freshness: quiet, gestureTraces: inside}), inside).toThrow('outside the served root')
        }

        expect(() => createFileServer({root, freshness: quiet, gestureTraces: traceFile})).not.toThrow();

        expect(parseOptions(['node', SCRIPT, '--record-gestures', traceFile], {})).toMatchObject({gestureTraces: traceFile});
        expect(parseOptions(['node', SCRIPT], {})).not.toHaveProperty('gestureTraces')
    });

    test('a trace file in missing directories outside the served root creates them; inside or through a link, nothing is created (#23854)', async () => {
        const nested  = path.join(outside, 'missing', 'deeper', 'traces.ndjson'),
              link    = path.join(outside, 'into-root'),
              created = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-record-other-')),
              entries = () => fs.readdirSync(root).sort(),
              before  = entries();

        let traced;

        try {
            traced = createFileServer({root, freshness: quiet, gestureTraces: nested});
            expect(fs.statSync(path.dirname(nested)).isDirectory()).toBe(true);

            // The trace lands in the directory that was created.
            const tracedBase = `http://localhost:${await listen(traced, {port: 0, strict: true})}`,
                  response   = await fetch(`${tracedBase}/__gesture-traces`, {
                      body   : JSON.stringify({target: 'nested', frames: []}),
                      headers: {'Content-Type': 'application/json', Origin: tracedBase},
                      method : 'POST'
                  });

            expect(response.status).toBe(204);
            expect(fs.readFileSync(nested, 'utf8')).toBe('{"target":"nested","frames":[]}\n');

            // A junction needs no privilege on Windows; other platforms ignore the type and make a symlink.
            fs.rmSync(link, {force: true});
            fs.symlinkSync(root, link, 'junction');

            for (const inside of [path.join(root, 'missing', 'deeper', 'traces.ndjson'), path.join(link, 'missing', 'deeper', 'traces.ndjson')]) {
                expect(() => createFileServer({root, freshness: quiet, gestureTraces: inside}), inside).toThrow('outside the served root');
                expect(entries(), inside).toEqual(before)
            }

            // A path that cannot become a directory fails with the flag's name, not a raw ENOENT.
            fs.writeFileSync(path.join(created, 'file'), '');
            expect(() => createFileServer({root, freshness: quiet, gestureTraces: path.join(created, 'file', 'sub', 'traces.ndjson')}))
                .toThrow('--record-gestures cannot create the directory of');

            // POSIX lstat answers a path below a file with ENOTDIR, where Windows answers ENOENT: the same message either way.
            const originalLstat = fs.lstatSync,
                  belowFile     = path.join(created, 'file') + path.sep;

            fs.lstatSync = (entry, ...rest) => {
                if (String(entry).startsWith(belowFile)) {
                    throw Object.assign(new Error(`ENOTDIR: not a directory, lstat '${entry}'`), {code: 'ENOTDIR'})
                }
                return originalLstat(entry, ...rest)
            };

            try {
                expect(() => createFileServer({root, freshness: quiet, gestureTraces: path.join(created, 'file', 'sub', 'traces.ndjson')}))
                    .toThrow('--record-gestures cannot create the directory of')
            } finally {
                fs.lstatSync = originalLstat
            }
        } finally {
            traced?.closeAllConnections();
            traced?.close();
            fs.rmSync(link, {force: true});
            fs.rmSync(created, {force: true, recursive: true})
        }
    });
});

test.describe('fileServer auto-refresh (#23576)', () => {
    const quiet = {onListening() {}, onRequest() {}};

    let base, root, server;

    test.beforeAll(async () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-autorefresh-root-'));

        fs.mkdirSync(path.join(root, 'apps/demo'), {recursive: true});
        fs.mkdirSync(path.join(root, 'examples/demo'), {recursive: true});
        fs.mkdirSync(path.join(root, 'dist/development/css'), {recursive: true});
        fs.writeFileSync(path.join(root, 'index.html'), '<!DOCTYPE html>\n<html><head><title>dev</title></head></html>');
        fs.writeFileSync(path.join(root, 'apps/demo/app.css'), 'body { color: red; }\n');
        fs.writeFileSync(path.join(root, 'apps/demo/Main.mjs'), 'export default {};\n');
        fs.writeFileSync(path.join(root, 'examples/demo/app.mjs'), 'export default {};\n');
        fs.writeFileSync(path.join(root, 'dist/development/css/Global.css'), 'body { color: red; }\n');
        fs.writeFileSync(path.join(root, 'plain.txt'), 'plain');

        server = createFileServer({
            root,
            freshness  : quiet,
            autoRefresh: {debounceMs: 25}
        });
        base = `http://localhost:${await listen(server, {port: 0, strict: true})}`
    });

    test.afterAll(() => {
        server.closeAllConnections();
        server.close();
        fs.rmSync(root, {force: true, recursive: true})
    });

    test('parseOptions honors --auto-refresh and --no-auto-refresh, and main keeps autoRefresh opt-in by default', async () => {
        expect(parseOptions(['node', SCRIPT], {})).not.toHaveProperty('autoRefresh');
        expect(parseOptions(['node', SCRIPT, '--auto-refresh'], {})).toMatchObject({autoRefresh: true});
        expect(parseOptions(['node', SCRIPT, '--auto-refresh', '--no-auto-refresh'], {})).toMatchObject({autoRefresh: false});

        const defaultPort   = await freePort(),
              defaultServer = await main({argv: ['node', SCRIPT, '--port', String(defaultPort), '--no-open'], env: {}, root});

        try {
            const html = await (await fetch(`http://localhost:${defaultPort}/index.html`)).text();
            expect(html).not.toContain(DEV_RELOAD_CLIENT_PATH);
            expect((await fetch(`http://localhost:${defaultPort}${DEV_RELOAD_CLIENT_PATH}`)).status).toBe(404);
            expect((await fetch(`http://localhost:${defaultPort}${DEV_RELOAD_PATH}`)).status).toBe(404)
        } finally {
            defaultServer.close()
        }

        const optInPort   = await freePort(),
              optInServer = await main({argv: ['node', SCRIPT, '--port', String(optInPort), '--no-open', '--auto-refresh'], env: {}, root});

        try {
            const html = await (await fetch(`http://localhost:${optInPort}/index.html`)).text();
            expect(html).toContain(`<script src="${DEV_RELOAD_CLIENT_PATH}"></script>`)
        } finally {
            optInServer.close()
        }
    });

    test('server-start refreshes on save, and no test run starts it that way', () => {
        const repoRoot  = path.resolve(path.dirname(SCRIPT), '../..'),
              directory = path.join(repoRoot, 'test/playwright'),
              {scripts} = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')),
              commands  = fs.readdirSync(directory)
                  .filter(name => /^playwright\.config.*\.mjs$/.test(name))
                  .flatMap(name => fs.readFileSync(path.join(directory, name), 'utf8').match(/npm run server-start[^`]*/g) ?? []);

        expect(parseOptions(scripts['server-start'].split(' '), {})).toMatchObject({autoRefresh: true});
        expect(commands.length).toBeGreaterThan(0);

        for (const command of commands) {
            const flags = command.slice(command.indexOf(' -- ') + 4).replace(/\$\{PORT\}/, '1').split(' ');

            expect(parseOptions(['node', SCRIPT, '--auto-refresh', ...flags], {}), command).toMatchObject({autoRefresh: false})
        }
    });

    test('createFileServer leaves autoRefresh disabled by default', async () => {
        const plain     = createFileServer({root, freshness: quiet}),
              plainBase = `http://localhost:${await listen(plain, {port: 0, strict: true})}`;

        try {
            const html = await (await fetch(`${plainBase}/index.html`)).text();
            expect(html).not.toContain(DEV_RELOAD_CLIENT_PATH);
            expect((await fetch(`${plainBase}${DEV_RELOAD_CLIENT_PATH}`)).status).toBe(404);
            expect((await fetch(`${plainBase}${DEV_RELOAD_PATH}`)).status).toBe(404)
        } finally {
            plain.closeAllConnections();
            plain.close()
        }
    });

    test('injects same-origin reload script tag into HTML pages, serves the client JS, and leaves static assets untouched', async () => {
        const response = await fetch(`${base}/index.html`),
              html     = await response.text();

        expect(html.startsWith(`<!DOCTYPE html><script src="${DEV_RELOAD_CLIENT_PATH}"></script>`)).toBe(true);
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(await (await fetch(`${base}/plain.txt`)).text()).toBe('plain');

        const clientRes  = await fetch(`${base}${DEV_RELOAD_CLIENT_PATH}`),
              clientCode = await clientRes.text();

        expect(clientRes.status).toBe(200);
        expect(clientRes.headers.get('content-type')).toContain('text/javascript');
        expect(clientRes.headers.get('cache-control')).toBe('no-store');
        expect(clientCode).toContain('function devReloadClient(');
        expect(clientCode).toContain(JSON.stringify({endpoint: DEV_RELOAD_PATH, noticeStyles: `${DEV_RELOAD_PATH}/notice.css`}))
    });

    test('marks configured Neo pages for guarded reload without marking a plain page', async () => {
        const directory = path.join(root, 'apps/demo'),
              html      = '<!doctype html><title>Application</title>';

        fs.writeFileSync(path.join(directory, 'index.html'), html);
        fs.writeFileSync(path.join(directory, 'neo-config.json'), JSON.stringify({environment: 'development'}));

        expect(await (await fetch(`${base}/apps/demo/index.html`)).text())
            .toContain(`<script src="${DEV_RELOAD_CLIENT_PATH}" data-neo-dev-app></script>`);
        expect(await (await fetch(`${base}/index.html`)).text())
            .toContain(`<script src="${DEV_RELOAD_CLIENT_PATH}"></script>`);

        fs.writeFileSync(path.join(directory, 'notes.html'), html);
        expect(await (await fetch(`${base}/apps/demo/notes.html`)).text()).toContain('data-neo-dev-app');

        const css = await fetch(`${base}${DEV_RELOAD_PATH}/notice.css`);
        expect(css.status).toBe(200);
        expect(css.headers.get('content-type')).toContain('text/css');
        expect(await css.text()).toContain('#neo-dev-reload-notice')
    });

    test('preserves compiled HTML and its validators when an opted-in server mounts it', async () => {
        const mount = 'dist/production/apps/demo',
              dir   = path.join(root, mount),
              html  = `<!doctype html><base href="/${mount}/"><title>Built app</title>`;

        fs.mkdirSync(dir, {recursive: true});
        fs.writeFileSync(path.join(dir, 'index.html'), html);
        fs.writeFileSync(path.join(dir, 'neo-config.json'), JSON.stringify({environment: 'dist/production', routerMode: 'pathname'}));
        fs.mkdirSync(path.join(root, 'apps/deployed'));
        fs.writeFileSync(path.join(root, 'apps/deployed/index.html'), html);
        fs.writeFileSync(path.join(root, 'apps/deployed/neo-config.json'), JSON.stringify({environment: 'dist/production'}));

        const mounted = createFileServer({root, freshness: quiet, spaRoot: mount, autoRefresh: true}),
              origin  = `http://localhost:${await listen(mounted, {port: 0, strict: true})}`;

        try {
            for (const route of [`/${mount}/index.html`, '/rooms/north', '/apps/deployed/index.html']) {
                const url = `${origin}${route}`,
                      res = await fetch(url),
                      tag = res.headers.get('etag');

                expect(res.status).toBe(200);
                expect(await res.text()).toBe(html);
                expect(tag).toBeTruthy();
                expect((await fetch(url, {headers: {'If-None-Match': tag}})).status).toBe(304)
            }
        } finally {
            mounted.closeAllConnections();
            mounted.close()
        }
    });

    test('streams app and example edits and generated development CSS updates', async () => {
        const controller = new AbortController(),
              response   = await fetch(`${base}${DEV_RELOAD_PATH}`, {signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])});

        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('text/event-stream');

        const reader  = response.body.getReader(),
              decoder = new TextDecoder();

        let buffer = '';
        const readUntil = async predicate => {
            const deadline = Date.now() + 5000;
            while (!predicate(buffer)) {
                if (Date.now() > deadline) throw new Error(`Timed out waiting for SSE data. Buffer: ${buffer}`);
                const {done, value} = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, {stream: true})
            }
            return buffer
        };

        try {
            await readUntil(text => text.includes(': connected\n\n'));

            fs.writeFileSync(path.join(root, 'apps/demo/app.css'), 'body { color: blue; }\n');
            await readUntil(text => text.includes('event: css\n'));

            fs.writeFileSync(path.join(root, 'apps/demo/Main.mjs'), 'export default {v: 2};\n');
            await readUntil(text => text.includes('event: reload\n'));

            buffer = '';
            fs.writeFileSync(path.join(root, 'examples/demo/app.mjs'), 'export default {v: 3};\n');
            await readUntil(text => text.includes('event: reload\n') && text.includes('examples'));

            buffer = '';
            fs.writeFileSync(path.join(root, 'dist/development/css/Global.css'), 'body { color: green; }\n');
            await readUntil(text => text.includes('event: css\n') && text.includes('Global.css'))
        } finally {
            controller.abort()
        }
    });

    test('configured Neo page holds source saves until its runtime authorizes reload', async () => {
        const savedEventSource = globalThis.EventSource,
              savedDocument    = globalThis.document,
              savedWindow      = globalThis.window,
              savedBridge      = globalThis.neoDevRefresh,
              savedNavigator   = Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
              body             = [],
              head             = [];

        let currentSource,
            reloads = 0;

        class FakeEventSource extends EventTarget {
            constructor() {
                super();
                currentSource = this
            }
            close() {}
        }

        const win = new EventTarget();
        win.location = {reload: () => { reloads++ }};

        Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {}});
        globalThis.EventSource = FakeEventSource;
        globalThis.window = win;
        globalThis.document = {
            currentScript : {hasAttribute: name => name === 'data-neo-dev-app'},
            body          : {append: node => body.push(node)},
            head          : {append: node => head.push(node)},
            createElement : tagName => ({tagName, setAttribute(name, value) {this[name] = value}}),
            getElementById: id => body.find(node => node.id === id)
        };

        try {
            devReloadClient({endpoint: DEV_RELOAD_PATH, noticeStyles: `${DEV_RELOAD_PATH}/notice.css`});

            currentSource.dispatchEvent(new Event('reload'));
            await expect.poll(() => body.length).toBe(1);
            const notice = body[0];
            expect(notice.role).toBe('status');
            expect(head[0].href).toBe(`${DEV_RELOAD_PATH}/notice.css`);
            expect(reloads).toBe(0);

            let requests = 0;
            globalThis.neoDevRefresh.requestSourceReload = () => { requests++; return false; };
            currentSource.dispatchEvent(new Event('reload'));
            await expect.poll(() => requests).toBe(1);
            expect(body).toEqual([notice]);
            expect(head).toHaveLength(1);
            expect(reloads).toBe(0);

            globalThis.neoDevRefresh.requestSourceReload = () => { globalThis.neoDevRefresh.reload(); return true; };
            currentSource.dispatchEvent(new Event('reload'));
            await expect.poll(() => reloads).toBe(1)
        } finally {
            savedEventSource === undefined ? delete globalThis.EventSource : globalThis.EventSource = savedEventSource;
            savedDocument    === undefined ? delete globalThis.document    : globalThis.document = savedDocument;
            savedWindow      === undefined ? delete globalThis.window      : globalThis.window = savedWindow;
            savedBridge      === undefined ? delete globalThis.neoDevRefresh : globalThis.neoDevRefresh = savedBridge;
            Object.defineProperty(globalThis, 'navigator', savedNavigator)
        }
    });

    test('devReloadClient keeps one live stylesheet link across overlapping CSS notifications and preserves last loaded sheet on error', () => {
        const savedEventSource = globalThis.EventSource,
              savedDocument    = globalThis.document,
              savedWindow      = globalThis.window,
              savedNavigator   = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

        const links = [];

        const makeLink = (initialAttrs = {}) => {
            const target = new EventTarget(),
                  attrs  = new Map(Object.entries(initialAttrs));

            Object.defineProperty(target, 'href', {
                get() {return attrs.get('href') || ''},
                set(v) {attrs.set('href', String(v))}
            });
            target.getAttribute    = name => attrs.has(name) ? attrs.get(name) : null;
            target.setAttribute    = (name, value) => attrs.set(name, String(value));
            target.removeAttribute = name => attrs.delete(name);
            target.hasAttribute    = name => attrs.has(name);
            target.cloneNode       = () => makeLink(Object.fromEntries(attrs));
            target.after           = node => {
                const idx = links.indexOf(target);
                if (idx >= 0) links.splice(idx + 1, 0, node)
            };
            target.remove = () => {
                const idx = links.indexOf(target);
                if (idx >= 0) links.splice(idx, 1)
            };
            return target
        };

        let activeSource;
        class FakeEventSource extends EventTarget {
            constructor(url) {
                super();
                this.url    = url;
                this.closed = false;
                activeSource = this
            }
            close() {this.closed = true}
        }

        const original = makeLink({rel: 'stylesheet', href: 'dist/development/css/theme.css'});
        links.push(original);

        const win = new EventTarget();
        win.location = {
            href  : 'http://localhost:8080/apps/demo/index.html',
            origin: 'http://localhost:8080',
            reload: () => {}
        };

        Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {}});
        globalThis.EventSource = FakeEventSource;
        globalThis.window      = win;
        globalThis.document    = {
            baseURI         : 'http://localhost:8080/apps/demo/index.html',
            querySelectorAll: () => [...links]
        };

        try {
            devReloadClient({endpoint: DEV_RELOAD_PATH});

            // Two overlapping CSS notifications before the first replacement finishes loading
            activeSource.dispatchEvent(new Event('css'));
            expect(links).toHaveLength(2);
            const firstReplacement = links[1];

            activeSource.dispatchEvent(new Event('css'));
            // The superseded pending link is removed; original stays until the latest replacement loads
            expect(links).toHaveLength(2);
            expect(links[0]).toBe(original);
            const secondReplacement = links[1];
            expect(secondReplacement).not.toBe(firstReplacement);
            expect(secondReplacement.getAttribute('data-neo-canonical-href')).toBe('http://localhost:8080/apps/demo/dist/development/css/theme.css');

            // Late load on superseded link must not remove the active sheet
            firstReplacement.dispatchEvent(new Event('load'));
            expect(links).toEqual([original, secondReplacement]);

            // Latest replacement loads -> settles to exactly one link
            secondReplacement.dispatchEvent(new Event('load'));
            expect(links).toEqual([secondReplacement]);
            expect(secondReplacement.hasAttribute('data-neo-reload-pending')).toBe(false);

            // Subsequent CSS notification that fails to load preserves the last loaded sheet
            activeSource.dispatchEvent(new Event('css'));
            expect(links).toHaveLength(2);
            const failedReplacement = links[1];
            failedReplacement.dispatchEvent(new Event('error'));
            expect(links).toEqual([secondReplacement])
        } finally {
            savedEventSource === undefined ? delete globalThis.EventSource : globalThis.EventSource = savedEventSource;
            savedDocument    === undefined ? delete globalThis.document    : globalThis.document    = savedDocument;
            savedWindow      === undefined ? delete globalThis.window      : globalThis.window      = savedWindow;
            Object.defineProperty(globalThis, 'navigator', savedNavigator)
        }
    })
});
