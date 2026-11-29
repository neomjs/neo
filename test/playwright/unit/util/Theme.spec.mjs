import {test, expect}                            from '@playwright/test';
import {getThemeResourcePath, resolveStartTheme} from '../../../../src/util/Theme.mjs';

test('theme resources resolve beside the workspace or distribution using the existing worker layout', () => {
    const cases = [
        ['development', '/workspace/src/worker/App.mjs', '/workspace'],
        ['development', '/workspace/node_modules/neo.mjs/src/worker/App.mjs', '/workspace'],
        ['dist/development', '/workspace/dist/development/appworker.js', '/workspace/dist/development'],
        ['dist/esm', '/workspace/dist/esm/src/worker/App.mjs', '/workspace/dist/esm'],
        ['dist/production', '/workspace/dist/production/appworker.js', '/workspace/dist/production']
    ];

    for (const [environment, worker, base] of cases) {
        const workerBasePath = worker.slice(0, worker.lastIndexOf('/') + 1),
              location       = 'https://example.invalid' + worker,
              config         = {environment, workerBasePath};

        for (const filename of ['theme-map.json', 'theme-hooks.json']) {
            expect(new URL(getThemeResourcePath(filename, config), location).pathname).toBe(base + '/resources/' + filename)
        }
    }
});

test.describe('Neo.util.Theme resolveStartTheme', () => {
    const themes = ['neo-theme-light', 'neo-theme-neo-dark'];

    test('returns the theme a configured `?theme=` names', () => {
        const url = new URL('https://neomjs.com/?theme=neo-theme-neo-dark');

        expect(resolveStartTheme({prefersDarkTheme: false, themes, url})).toBe('neo-theme-neo-dark');
    });

    test('ignores a `?theme=` that is not configured', () => {
        const url = new URL('https://neomjs.com/?theme=neo-theme-unknown');

        expect(resolveStartTheme({prefersDarkTheme: false, themes, url})).toBe('neo-theme-light');
    });

    test('opens a requested Neo Dark on the classic Dark when only that one is configured', () => {
        const url = new URL('https://neomjs.com/?theme=neo-theme-neo-dark');

        // The engine's default themes: no Neo Dark, so the first one would be a light theme
        expect(resolveStartTheme({
            prefersDarkTheme: false,
            themes          : ['neo-theme-light', 'neo-theme-dark', 'neo-theme-neo-light'],
            url
        })).toBe('neo-theme-dark');
    });

    test('opens a requested Neo Light on the classic Light, even on a dark system', () => {
        const url = new URL('https://neomjs.com/?theme=neo-theme-neo-light');

        // A classic pair listed dark first: the explicit request outranks both the order and the system
        expect(resolveStartTheme({
            prefersDarkTheme: true,
            themes          : ['neo-theme-dark', 'neo-theme-light'],
            url
        })).toBe('neo-theme-light');
    });

    test('prefers the dark theme on a dark system when it is configured', () => {
        const url = new URL('https://neomjs.com/');

        expect(resolveStartTheme({prefersDarkTheme: true, themes, url})).toBe('neo-theme-neo-dark');
    });

    test('falls back to the first configured theme on a dark system without the dark theme configured', () => {
        const url = new URL('https://neomjs.com/');

        expect(resolveStartTheme({prefersDarkTheme: true, themes: ['neo-theme-light'], url})).toBe('neo-theme-light');
    });

    test('falls back to the first configured theme on a light system', () => {
        const url = new URL('https://neomjs.com/');

        expect(resolveStartTheme({prefersDarkTheme: false, themes, url})).toBe('neo-theme-light');
    });

    test('reads the plain object shape Neo.config.url ships as', () => {
        const url = {search: '?theme=neo-theme-neo-dark'};

        expect(resolveStartTheme({prefersDarkTheme: false, themes, url})).toBe('neo-theme-neo-dark');
    });

    test('tolerates a missing url', () => {
        expect(resolveStartTheme({prefersDarkTheme: false, themes})).toBe('neo-theme-light');
    });
});
