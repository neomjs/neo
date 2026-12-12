import {test, expect}  from '@playwright/test';
import {spawnSync}     from 'node:child_process';
import fs              from 'node:fs';
import os              from 'node:os';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));

test.describe('buildScripts/create scripts run from a consumer workspace (#21825)', () => {
    let root, engineLink;

    // A workspace runs the engine's scripts as `node ./node_modules/neo.mjs/buildScripts/create/<script>`
    const run = (script, args) => spawnSync(process.execPath, [`./node_modules/neo.mjs/buildScripts/create/${script}`, ...args], {
        cwd: root, encoding: 'utf8', input: ''
    });

    const exists = file => fs.existsSync(path.join(root, file));

    test.beforeEach(() => {
        root       = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'neo-create-component-'));
        engineLink = path.join(root, 'node_modules/neo.mjs');

        // The shape `npx neo-app` generates: its own package, an app folder and `buildScripts/myApps.json`
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'ws', version: '1.0.0'}));
        fs.mkdirSync(path.join(root, 'apps/myapp/view'), {recursive: true});
        fs.mkdirSync(path.join(root, 'buildScripts'));
        fs.writeFileSync(path.join(root, 'buildScripts/myApps.json'), JSON.stringify({apps: ['MyApp']}));
        fs.mkdirSync(path.dirname(engineLink));
        fs.symlinkSync(repoRoot, engineLink, 'dir');
    });

    test.afterEach(() => {
        // Unlink the engine first, so removing the workspace can never reach the checkout behind the link
        fs.unlinkSync(engineLink);
        fs.rmSync(root, {recursive: true, force: true});
    });

    test('create-component writes a view class and its style stub into the workspace', () => {
        test.setTimeout(60_000);

        const result = run('component.mjs', ['-c', 'MyApp.view.Foo', '-b', 'container.Base', '-n', 'no', '-C', 'no', '-p', 'no']);

        expect(result.status, result.stderr).toBe(0);
        expect(exists('apps/myapp/view/Foo.mjs')).toBe(true);
        expect(exists('resources/css/src/apps/myapp/Foo.css')).toBe(true);
    });

    test('create-component refuses a second run and preserves both class and CSS files (#24093)', () => {
        test.setTimeout(60_000);

        const args  = ['-c', 'MyApp.view.Card', '-b', 'container.Base', '-n', 'no', '-C', 'no', '-p', 'no'],
              first = run('component.mjs', args);

        expect(first.status, first.stderr).toBe(0);

        const clsFile = path.join(root, 'apps/myapp/view/Card.mjs'),
              cssFile = path.join(root, 'resources/css/src/apps/myapp/Card.css'),
              clsEdit = '// keep class\n' + fs.readFileSync(clsFile, 'utf8'),
              cssEdit = '/* keep css */\n' + fs.readFileSync(cssFile, 'utf8');

        fs.writeFileSync(clsFile, clsEdit);
        fs.writeFileSync(cssFile, cssEdit);

        const second = run('component.mjs', args);

        expect(second.status).toBe(1);
        expect(second.stderr).toContain('Existing files:');
        expect(second.stderr).toContain(clsFile);
        expect(fs.readFileSync(clsFile, 'utf8')).toBe(clsEdit);
        expect(fs.readFileSync(cssFile, 'utf8')).toBe(cssEdit);

        // Removing only the class file still stops on the existing CSS stub before overwriting it
        fs.unlinkSync(clsFile);
        const cssOnly = run('css.mjs', ['-c', 'MyApp.view.Card', '-b', 'container.Base']);

        expect(cssOnly.status).toBe(1);
        expect(cssOnly.stderr).toContain('Existing files:');
        expect(cssOnly.stderr).toContain(cssFile);
        expect(fs.readFileSync(cssFile, 'utf8')).toBe(cssEdit);
    });

    test('create-class, create-app and create-app-minimal each run with arguments', () => {
        test.setTimeout(60_000);

        const app = ['-m', 'DragDrop,Stylesheet', '-s', 'no', '-t', 'neo-light', '-u', 'no'];

        for (const [script, args, file] of [
            ['class.mjs',      ['-c', 'MyApp.view.Bar', '-b', 'container.Base', '-n', 'no', '-C', 'no', '-p', 'no'], 'apps/myapp/view/Bar.mjs'],
            ['app.mjs',        ['-a', 'Alpha', ...app],                                                         'apps/alpha/app.mjs'],
            ['appMinimal.mjs', ['-a', 'Beta', ...app],                                                          'apps/beta/app.mjs']
        ]) {
            const result = run(script, args);

            expect(result.status, `${script}: ${result.stderr}`).toBe(0);
            expect(exists(file), file).toBe(true);
        }
    });
});

test.describe('create-component starts the example server only when asked (#22251)', () => {
    // `ttyStdin` is preloaded with `node --import` like the stub: the run then sees an interactive terminal
    const preload  = new URL('./fixtures/registerChildProcessStub.mjs', import.meta.url).href,
          script   = path.join(repoRoot, 'buildScripts/create/component.mjs'),
          ttyStdin = 'data:text/javascript,Object.defineProperty(process.stdin, "isTTY", {value: true});',
          neo      = ['-c', 'Neo.form.field.Foo', '-b', 'component.Base', '-n', 'no'],
          scaffold = ['create/class', 'create/css', 'create/example', 'build/themes'];

    let root, log;

    // Every subprocess is stubbed: each step's script is recorded in `log` and nothing is written or served
    const launch = (args, isTTY) => {
        const result = spawnSync(process.execPath, ['--import', preload, ...(isTTY ? ['--import', ttyStdin] : []), script, ...args], {
            cwd: root, encoding: 'utf8', input: '', env: {...process.env, NEO_STUB_LOG: log}
        });

        expect(result.status, result.stderr).toBe(0);

        // `<node> <engine>/buildScripts/util/fileServer.mjs --open /examples/a/b` => `util/fileServer --open /examples/a/b`
        return fs.readFileSync(log, 'utf8').trim().split('\n').map(line => {
            const [, folder, name, rest] = line.match(/(\w+)[\\/](\w+)\.mjs(.*)$/);
            return folder === 'util' ? `${folder}/${name}${rest}` : `${folder}/${name}`;
        });
    };

    test.beforeEach(() => {
        root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'neo-create-component-preview-'));
        log  = path.join(root, 'steps.log');
    });

    test.afterEach(() => {
        fs.rmSync(root, {recursive: true, force: true});
    });

    test('a Neo.* class in a terminal opens its example by default', () => {
        expect(launch(neo, true)).toEqual([...scaffold, 'util/fileServer --open /examples/form/field/foo']);
    });

    test('--no-preview keeps the scaffold and theme build and starts no server', () => {
        expect(launch([...neo, '--no-preview'], true)).toEqual(scaffold);
    });

    test('an app class in a terminal starts no server', () => {
        expect(launch(['-c', 'MyApp.view.Foo', '-b', 'container.Base', '-n', 'no', '-C', 'no', '-p', 'no'], true))
            .toEqual(['create/class', 'create/css', 'build/themes']);
    });

    test('a Neo.* class without a terminal starts no server', () => {
        expect(launch(neo, false)).toEqual(scaffold);
    });

    test('--help lists --no-preview', () => {
        const result = spawnSync(process.execPath, [script, '--help'], {encoding: 'utf8'});

        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain('--no-preview');
    });
});
