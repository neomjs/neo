import {test, expect}  from '@playwright/test';
import {execFileSync}  from 'node:child_process';
import fs              from 'node:fs';
import {createServer}  from 'node:http';
import os              from 'node:os';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';

const
    repoRoot   = fileURLToPath(new URL('../../../../', import.meta.url)),
    scriptPath = path.join(repoRoot, 'buildScripts/build/themes.mjs'),
    types      = {'.css': 'text/css', '.woff2': 'font/woff2'};

/**
 * @summary A theme created in a workspace declares its own face in its `Global.css`, and in a real browser that face
 * loads from the sheet every build mode emits, because the theme build copies the workspace's `resources/fonts` beside
 * the built sheets. A page links each mode's sheet as a window's `Stylesheet` addon does, then asks for the family.
 */
test.describe("A workspace theme's own face", () => {
    let root, server;

    test.beforeAll(async () => {
        root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'neo-workspace-theme-face-')));

        const write = (rel, content) => {
            fs.mkdirSync(path.dirname(path.join(root, rel)), {recursive: true});
            fs.writeFileSync(path.join(root, rel), content)
        };

        write('package.json', JSON.stringify({bugs: {url: 'https://example.invalid'}, name: 'demo-workspace', version: '1.0.0'}));
        write('resources/css/src/apps/demo/Widget.css', '.x { color: red; }\n');
        // A real face file, so the browser decodes what the url reaches
        write('resources/fonts/brand-sans/brand-sans.woff2', fs.readFileSync(path.join(repoRoot, 'resources/fonts/source-sans-3/source-sans-3-latin.woff2')));
        write('resources/css/theme-brand/Global.css',
            ":where(.neo-theme-brand) {\n    --neo-font-family-sans: 'Brand Sans', sans-serif;\n}\n\n" +
            "@font-face {\n    font-family: 'Brand Sans';\n    src: url('../../resources/fonts/brand-sans/brand-sans.woff2') format('woff2');\n}\n");

        execFileSync('node', [scriptPath, '-n', '-e', 'all', '-t', 'all'], {cwd: root, stdio: 'pipe'});

        server = createServer((request, response) => {
            const file = path.resolve(root, '.' + decodeURIComponent(new URL(request.url, 'http://localhost').pathname));

            if (request.url === '/') {
                response.writeHead(200, {'content-type': 'text/html'});
                response.end('<!doctype html><title>Workspace face</title>');
                return
            }

            fs.readFile(file.startsWith(root + path.sep) ? file : '', (error, data) => {
                response.writeHead(error ? 404 : 200, {'content-type': types[path.extname(file)] || 'application/octet-stream'});
                response.end(data)
            })
        });

        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    });

    test.afterAll(() => {
        server?.close();
        root && fs.rmSync(root, {force: true, recursive: true})
    });

    for (const mode of ['development', 'esm', 'production']) {
        test(`loads from the dist/${mode} sheet`, async ({page}) => {
            const origin = `http://127.0.0.1:${server.address().port}`;

            await page.goto(origin + '/');

            const status = await page.evaluate(async href => {
                const link = Object.assign(document.createElement('link'), {href, rel: 'stylesheet'});

                await new Promise((resolve, reject) => {
                    link.onload  = resolve;
                    link.onerror = () => reject(new Error('sheet ' + href));
                    document.head.append(link)
                });

                try {
                    const [face] = await document.fonts.load("16px 'Brand Sans'");

                    return face?.status ?? 'no face'
                } catch (error) {
                    return error.name
                }
            }, `${origin}/dist/${mode}/css/theme-brand/Global.css`);

            expect(status).toBe('loaded')
        })
    }
});
