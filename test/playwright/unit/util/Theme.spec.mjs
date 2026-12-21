import {test, expect}                                                                                           from '@playwright/test';
import {DENSITY_CLASSES, expandThemeCatalog, getStartTheme, isDensityClass, needsThemeScope, resolveStartTheme} from '../../../../src/util/Theme.mjs';

test.describe('Neo.util.Theme density helpers', () => {
    test('exposes frozen official density classes and recognizes them', () => {
        expect(Object.isFrozen(DENSITY_CLASSES)).toBe(true);
        expect(DENSITY_CLASSES).toEqual(['neo-density-compact', 'neo-density-comfortable']);

        expect(isDensityClass('neo-density-compact')).toBe(true);
        expect(isDensityClass('neo-density-comfortable')).toBe(true);
        expect(isDensityClass('neo-density-default')).toBe(false);
        expect(isDensityClass('neo-theme-neo-light')).toBe(false);
        expect(isDensityClass('neo-theme-scope')).toBe(false);
        expect(isDensityClass('')).toBe(false);
    });

    test('needsThemeScope detects inline roles and nested density classes without a theme carrier', () => {
        expect(needsThemeScope({cls: ['neo-density-compact']})).toBe(true);
        expect(needsThemeScope({cls: 'neo-panel neo-density-comfortable'})).toBe(true);
        expect(needsThemeScope({cls: 'neo-panel neo-button'})).toBe(false);
        expect(needsThemeScope({cls: ['neo-theme-neo-light', 'neo-density-compact']})).toBe(false);
        expect(needsThemeScope({cls: ['neo-panel'], style: {'--neo-color-accent': '#123456'}})).toBe(true);
        expect(needsThemeScope({cls: ['neo-panel'], style: {'--neo-color-accent': ''}})).toBe(false);
        expect(needsThemeScope({cls: ['neo-panel'], style: {color: 'red'}})).toBe(false);
        expect(needsThemeScope({})).toBe(false);
    });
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

    test('an unavailable peer theme opens a configured theme of the same scheme before the OS preference', () => {
        for (const [family, scheme] of [['emmy', 'dark'], ['emmy', 'light'], ['another-family', 'dark']]) {
            const url = new URL('https://neomjs.com/?theme=neo-theme-' + family + '-' + scheme);
            for (const prefix of ['neo-theme-', 'neo-theme-neo-']) {
                const opposite = scheme === 'light' ? 'dark' : 'light';
                expect(resolveStartTheme({prefersDarkTheme: scheme === 'light', themes: [prefix + opposite, prefix + scheme], url})).toBe(prefix + scheme)
            }
        }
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

    test('picks the first theme\'s own dark scheme on a dark system when Neo Dark is not configured', () => {
        const url = new URL('https://neomjs.com/');

        expect(resolveStartTheme({prefersDarkTheme: true, themes: ['neo-theme-ada-light', 'neo-theme-ada-dark'], url})).toBe('neo-theme-ada-dark');
        expect(resolveStartTheme({prefersDarkTheme: true, themes: ['neo-theme-mnemosyne-dark', 'neo-theme-mnemosyne-light'], url})).toBe('neo-theme-mnemosyne-dark');
        expect(resolveStartTheme({prefersDarkTheme: false, themes: ['neo-theme-ada-light', 'neo-theme-ada-dark'], url})).toBe('neo-theme-ada-light')
    });

    test('a catalog offers more themes to a request, while the OS reads only the configured ones', () => {
        const offered = ['neo-theme-ada-light', 'neo-theme-ada-dark', 'neo-theme-neo-dark', 'neo-theme-neo-light'],
              themes  = ['neo-theme-ada-light', 'neo-theme-ada-dark'];

        expect(resolveStartTheme({offered, prefersDarkTheme: true, themes, url: new URL('https://neomjs.com/')})).toBe('neo-theme-ada-dark');
        expect(resolveStartTheme({offered, prefersDarkTheme: false, themes, url: new URL('https://neomjs.com/?theme=neo-theme-neo-dark')})).toBe('neo-theme-neo-dark')
    });

    test('getStartTheme resolves the start theme a loader left unset, and keeps one it set', () => {
        const themes = ['neo-theme-neo-light', 'neo-theme-neo-dark', 'neo-theme-dark'],
              url    = {search: '?theme=neo-theme-dark'};

        expect(getStartTheme({themes, url})).toBe('neo-theme-dark');
        expect(getStartTheme({startTheme: 'neo-theme-neo-dark', themes, url})).toBe('neo-theme-neo-dark');
        expect(getStartTheme({themes: []})).toBeUndefined()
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

    test('opens the stored choice above the OS preference and below an explicit request', () => {
        const stored = 'neo-theme-neo-light',
              offer  = ['neo-theme-light', 'neo-theme-neo-light', 'neo-theme-neo-dark'];

        expect(resolveStartTheme({prefersDarkTheme: true, stored, themes: offer, url: new URL('https://neomjs.com/')})).toBe(stored);
        expect(resolveStartTheme({prefersDarkTheme: true, stored, themes: offer, url: new URL('https://neomjs.com/?theme=neo-theme-neo-dark')})).toBe('neo-theme-neo-dark');
    });

    test('ignores a stored choice that is not configured', () => {
        const offer = ['neo-theme-light', 'neo-theme-neo-dark'];

        expect(resolveStartTheme({prefersDarkTheme: true, stored: 'neo-theme-gone', themes: offer, url: new URL('https://neomjs.com/')})).toBe('neo-theme-neo-dark');
        expect(resolveStartTheme({prefersDarkTheme: false, stored: null, themes: offer, url: new URL('https://neomjs.com/')})).toBe('neo-theme-light');
    });

    test('reads configuredThemes and storedTheme directly from a window Neo.config shape', () => {
        const expanded = ['neo-theme-ada-light', 'neo-theme-ada-dark', 'neo-theme-neo-dark', 'neo-theme-neo-light'];

        expect(resolveStartTheme({
            configuredThemes: ['neo-theme-ada-light', 'neo-theme-ada-dark'],
            prefersDarkTheme: true,
            storedTheme     : null,
            themes          : expanded,
            url             : {search: ''}
        })).toBe('neo-theme-ada-dark');

        expect(resolveStartTheme({
            configuredThemes: ['neo-theme-ada-light', 'neo-theme-ada-dark'],
            prefersDarkTheme: true,
            storedTheme     : 'neo-theme-neo-light',
            themes          : expanded,
            url             : {search: ''}
        })).toBe('neo-theme-neo-light')
    });

    test('expandThemeCatalog pairs registered themes without inventing unregistered opposites', () => {
        expect(expandThemeCatalog({
            catalog  : ['neo-theme-b-dark', 'neo-theme-a-light', 'neo-theme-b-light', 'neo-theme-solo-dark'],
            preferred: ['neo-theme-a-light']
        })).toEqual(['neo-theme-a-light', 'neo-theme-b-dark', 'neo-theme-b-light', 'neo-theme-solo-dark'])
    });
});
