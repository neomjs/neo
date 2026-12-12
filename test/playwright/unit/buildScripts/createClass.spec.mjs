import {test, expect}   from '@playwright/test';
import {spawnSync}      from 'node:child_process';
import fs               from 'node:fs';
import os               from 'node:os';
import path             from 'node:path';
import {fileURLToPath}  from 'node:url';
import {guessBaseClass} from '../../../../buildScripts/create/class.mjs';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));

test.describe('buildScripts/create/class.mjs guessBaseClass()', () => {
    test('returns container.Viewport when className ends with Viewport (case-insensitive)', () => {
        expect(guessBaseClass('MyApp.view.Viewport')).toBe('container.Viewport');
        expect(guessBaseClass('MyApp.view.MainViewport')).toBe('container.Viewport');
        expect(guessBaseClass('Neo.examples.button.base.MainViewport')).toBe('container.Viewport');
    });

    test('preserves existing base class mappings for models, stores, components, controllers, stateProviders, tables, tabs, and containers', () => {
        expect(guessBaseClass('MyApp.model.User')).toBe('data.Model');
        expect(guessBaseClass('MyApp.store.Users')).toBe('data.Store');
        expect(guessBaseClass('MyApp.view.HeaderComponent')).toBe('component.Base');
        expect(guessBaseClass('MyApp.view.MainViewportController')).toBe('controller.Component');
        expect(guessBaseClass('MyApp.view.MainViewportStateProvider')).toBe('state.Provider');
        expect(guessBaseClass('MyApp.view.UserTable')).toBe('table.Container');
        expect(guessBaseClass('MyApp.view.MainTabContainer')).toBe('tab.Container');
        expect(guessBaseClass('MyApp.view.MainContainer')).toBe('container.Base');
    });
});

test.describe('buildScripts/create/class.mjs existing-file guard (#24093)', () => {
    let root, engineLink;

    test.beforeEach(() => {
        root       = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'neo-create-class-'));
        engineLink = path.join(root, 'node_modules/neo.mjs');
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'ws', version: '1.0.0'}));
        fs.mkdirSync(path.join(root, 'apps/myapp/view'), {recursive: true});
        fs.mkdirSync(path.join(root, 'buildScripts'));
        fs.writeFileSync(path.join(root, 'buildScripts/myApps.json'), JSON.stringify({apps: ['MyApp']}));
        fs.mkdirSync(path.dirname(engineLink));
        fs.symlinkSync(repoRoot, engineLink, 'dir');
    });

    test.afterEach(() => {
        fs.unlinkSync(engineLink);
        fs.rmSync(root, {recursive: true, force: true});
    });

    test('second run for the same class exits 1 and leaves the existing file byte-identical', () => {
        const args  = ['./node_modules/neo.mjs/buildScripts/create/class.mjs', '-c', 'MyApp.view.Panel', '-b', 'container.Base', '-n', 'no', '-C', 'no', '-p', 'no'],
              first = spawnSync(process.execPath, args, {cwd: root, encoding: 'utf8', input: ''});

        expect(first.status, first.stderr).toBe(0);

        const target = path.join(root, 'apps/myapp/view/Panel.mjs'),
              edited = '// hand edited\n' + fs.readFileSync(target, 'utf8');

        fs.writeFileSync(target, edited);

        const second = spawnSync(process.execPath, args, {cwd: root, encoding: 'utf8', input: ''});

        expect(second.status).toBe(1);
        expect(second.stderr).toContain('Existing files:');
        expect(second.stderr).toContain(target);
        expect(fs.readFileSync(target, 'utf8')).toBe(edited);
    });

    test('preflights model/store pairs before writing either file in both directions (#24093)', () => {
        const storeFile = path.join(root, 'apps/myapp/store/Books.mjs'),
              modelFile = path.join(root, 'apps/myapp/model/Book.mjs');

        fs.mkdirSync(path.dirname(storeFile), {recursive: true});
        fs.writeFileSync(storeFile, '// existing store\n');

        // Store -> Model direction: existing store blocks creating model
        const fromStore = spawnSync(process.execPath, [
            './node_modules/neo.mjs/buildScripts/create/class.mjs',
            '-c', 'MyApp.store.Books', '-b', 'data.Store', '-n', 'no', '-M', 'yes'
        ], {cwd: root, encoding: 'utf8', input: ''});

        expect(fromStore.status).toBe(1);
        expect(fromStore.stderr).toContain(storeFile);
        expect(fs.existsSync(modelFile)).toBe(false);
        expect(fs.readFileSync(storeFile, 'utf8')).toBe('// existing store\n');

        // Model -> Store direction: existing store blocks creating model
        const fromModel = spawnSync(process.execPath, [
            './node_modules/neo.mjs/buildScripts/create/class.mjs',
            '-c', 'MyApp.model.Book', '-b', 'data.Model', '-n', 'no', '-m', 'yes'
        ], {cwd: root, encoding: 'utf8', input: ''});

        expect(fromModel.status).toBe(1);
        expect(fromModel.stderr).toContain(storeFile);
        expect(fs.existsSync(modelFile)).toBe(false);
        expect(fs.readFileSync(storeFile, 'utf8')).toBe('// existing store\n');
    });
});
