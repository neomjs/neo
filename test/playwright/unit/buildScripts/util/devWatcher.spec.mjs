import {test, expect} from '@playwright/test';
import fs             from 'node:fs';
import os             from 'node:os';
import path           from 'node:path';

import {
    createDevWatcher,
    resolveAppWatchDirs,
    shouldIgnoreWatchPath
} from '../../../../../buildScripts/util/devWatcher.mjs';

test.describe('buildScripts/util/devWatcher (#23576)', () => {
    let root;

    const createStubWatch = () => {
        const listeners = new Map();

        const watch = (dir, _options, listener) => {
            listeners.set(dir, listener);
            return {
                close() {
                    listeners.delete(dir)
                },
                on() {}
            }
        };

        return {
            emit(dir, eventType, filename) {
                listeners.get(dir)?.(eventType, filename)
            },
            has(dir) {
                return listeners.has(dir)
            },
            watch
        }
    };

    test.beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-dev-watcher-'))
    });

    test.afterEach(() => {
        fs.rmSync(root, {force: true, recursive: true})
    });

    test('shouldIgnoreWatchPath filters dot-paths, node_modules, swap files and non-source extensions', () => {
        expect(shouldIgnoreWatchPath(null)).toBe(true);
        expect(shouldIgnoreWatchPath('.git/HEAD')).toBe(true);
        expect(shouldIgnoreWatchPath('myApp/.DS_Store')).toBe(true);
        expect(shouldIgnoreWatchPath('node_modules/pkg/index.js')).toBe(true);
        expect(shouldIgnoreWatchPath('myApp/Main.mjs~')).toBe(true);
        expect(shouldIgnoreWatchPath('myApp/Main.mjs.swp')).toBe(true);
        expect(shouldIgnoreWatchPath('myApp/Main.mjs.tmp')).toBe(true);
        expect(shouldIgnoreWatchPath('myApp/logo.png')).toBe(true);

        expect(shouldIgnoreWatchPath('myApp/view/Viewport.mjs')).toBe(false);
        expect(shouldIgnoreWatchPath('myApp/app.js')).toBe(false);
        expect(shouldIgnoreWatchPath('myApp/neo-config.json')).toBe(false);
        expect(shouldIgnoreWatchPath('myApp/index.html')).toBe(false);
        expect(shouldIgnoreWatchPath('myApp/resources/app.css')).toBe(false);
        expect(shouldIgnoreWatchPath('myApp/resources/app.scss')).toBe(false)
    });

    test('resolves source roots, examples and a separate development mount', () => {
        fs.mkdirSync(path.join(root, 'apps/portal'), {recursive: true});
        fs.mkdirSync(path.join(root, 'examples/button'), {recursive: true});
        fs.mkdirSync(path.join(root, 'src'));
        fs.mkdirSync(path.join(root, 'custom-app'));
        fs.mkdirSync(path.join(root, 'dist/production/apps/portal'), {recursive: true});

        expect(resolveAppWatchDirs(root, 'apps/portal')).toEqual([
            path.join(root, 'apps'),
            path.join(root, 'examples'),
            path.join(root, 'src')
        ]);

        expect(resolveAppWatchDirs(root, 'custom-app')).toEqual([
            path.join(root, 'apps'),
            path.join(root, 'examples'),
            path.join(root, 'src'),
            path.join(root, 'custom-app')
        ]);

        expect(resolveAppWatchDirs(root, 'dist/production/apps/portal')).toEqual(resolveAppWatchDirs(root))
    });

    test('debounces app source and CSS edits into separate css and reload notifications', async () => {
        const appsDir = path.join(root, 'apps');
        fs.mkdirSync(appsDir, {recursive: true});

        const events = [],
              stub   = createStubWatch();

        const watcher = createDevWatcher({
            root,
            debounceMs: 25,
            watch     : stub.watch,
            onNotify  : event => events.push(event)
        });

        try {
            expect(watcher.watchedDirs).toEqual([appsDir]);

            // CSS-only burst
            stub.emit(appsDir, 'change', path.join('portal', 'app.css'));
            stub.emit(appsDir, 'change', path.join('portal', 'app.css'));
            await new Promise(resolve => setTimeout(resolve, 60));

            expect(events).toEqual([{type: 'css', files: [path.join('apps', 'portal', 'app.css')]}]);

            // A mixed burst keeps CSS paint and source reload in their own channels.
            events.length = 0;
            stub.emit(appsDir, 'change', path.join('portal', 'app.css'));
            stub.emit(appsDir, 'change', path.join('portal', 'Main.mjs'));
            stub.emit(appsDir, 'change', path.join('portal', '.swp'));
            await new Promise(resolve => setTimeout(resolve, 60));

            expect(events).toEqual([
                {type: 'css', files: [path.join('apps', 'portal', 'app.css')]},
                {type: 'reload', files: [path.join('apps', 'portal', 'Main.mjs')]}
            ])
        } finally {
            watcher.close()
        }
    });

    test('waits for themeWatchListener completion before notifying css, and skips unready theme assets', async () => {
        const cssRoot    = path.join(root, 'resources/css'),
              outputRoot = path.join(root, 'dist/development/css'),
              themeFile  = path.join('src', 'Button.css'),
              outputFile = path.join('dist/development/css', themeFile);
        fs.mkdirSync(cssRoot, {recursive: true});

        const warnings    = [],
              stubUnready = createStubWatch();
        const unready     = createDevWatcher({
            root,
            watch        : stubUnready.watch,
            inspectThemes: () => ({ready: false}),
            logger       : {warn: message => warnings.push(message)}
        });
        expect(unready.watchedDirs).toEqual([]);
        expect(warnings).toEqual([
            '[file-server] Theme watching is unavailable. Build development themes, then restart the server.'
        ]);
        unready.close();
        fs.mkdirSync(outputRoot, {recursive: true});

        const events = [],
              stub   = createStubWatch();

        let resolveBuild;
        const themeWatchListener = (_eventType, filename) => new Promise(resolve => {
            resolveBuild = () => resolve({action: 'built', built: [String(filename)]})
        });

        const watcher = createDevWatcher({
            root,
            debounceMs: 10,
            watch     : stub.watch,
            themeWatchListener,
            onNotify  : event => events.push(event)
        });

        try {
            expect(stub.has(cssRoot)).toBe(true);
            expect(stub.has(outputRoot)).toBe(true);
            stub.emit(cssRoot, 'change', themeFile);
            stub.emit(outputRoot, 'rename', themeFile);

            // Notified only after the theme build promise resolves.
            await new Promise(resolve => setTimeout(resolve, 20));
            expect(events).toEqual([]);

            resolveBuild();
            stub.emit(outputRoot, 'change', themeFile);
            await expect.poll(() => events).toEqual([{type: 'css', files: [outputFile]}]);

            stub.emit(outputRoot, 'change', themeFile);
            await expect.poll(() => events).toEqual([
                {type: 'css', files: [outputFile]},
                {type: 'css', files: [outputFile]}
            ])
        } finally {
            watcher.close()
        }
    });

    test('close() cancels pending notifications and closes watchers', async () => {
        const appsDir = path.join(root, 'apps');
        fs.mkdirSync(appsDir, {recursive: true});

        const events = [],
              stub   = createStubWatch();

        const watcher = createDevWatcher({
            root,
            debounceMs: 50,
            watch     : stub.watch,
            onNotify  : event => events.push(event)
        });

        stub.emit(appsDir, 'change', path.join('portal', 'Main.mjs'));
        watcher.close();

        await new Promise(resolve => setTimeout(resolve, 80));
        expect(events).toEqual([]);
        expect(stub.has(appsDir)).toBe(false)
    })
});
