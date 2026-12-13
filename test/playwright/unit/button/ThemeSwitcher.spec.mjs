import {setup}          from '../../setup.mjs';
import {test, expect}   from '@playwright/test';
import Neo              from '../../../../src/Neo.mjs';
import * as core        from '../../../../src/core/_export.mjs';
import Container        from '../../../../src/container/Base.mjs';
import TextField        from '../../../../src/form/field/Text.mjs';
import ThemeSwitcher    from '../../../../src/button/ThemeSwitcher.mjs';
import Viewport         from '../../../../src/container/Viewport.mjs';
import {holdThemeLoads} from '../../util/heldThemeLoads.mjs';

const appName = 'Test.Unit.ThemeSwitcher',
      light   = 'neo-theme-neo-light',
      dark    = 'neo-theme-neo-dark',
      classic = 'neo-theme-dark',
      studio  = 'neo-theme-company-studio-night';

setup({
    neoConfig: {themes: [light, dark, classic, studio]},
    appConfig: {name: appName}
});

test.describe('ThemeSwitcher transition ownership', () => {
    let host, switcher, originalDomAccess, reducedMotion;

    test.beforeEach(() => {
        originalDomAccess = Neo.main.DomAccess;
        reducedMotion = Neo.config.prefersReducedMotion;
        Neo.config.prefersReducedMotion = false;

        host = Neo.create(Container, {appName, theme: light});
        switcher = Neo.create(ThemeSwitcher, {appName, target: host, themes: [light, dark]})
    });

    test.afterEach(() => {
        switcher?.destroy();
        host?.destroy();
        Neo.main.DomAccess = originalDomAccess;
        Neo.config.prefersReducedMotion = reducedMotion
    });

    test('a toggle shows its action as its text, and keeps it as its name when the text is off', () => {
        expect(switcher.text).toBe('Switch to Neo Dark');
        expect(switcher.ariaLabel).toBe('Switch to Neo Dark');

        switcher.showText = false;

        expect(switcher.text).toBeNull();
        expect(switcher.ariaLabel).toBe('Switch to Neo Dark')
    });

    test('applies the selected theme if the reveal cannot reach the window', async () => {
        const reveal = [];
        Neo.main.DomAccess = {
            ...originalDomAccess,
            startViewTransition(data) {
                reveal.push(data);
                return Promise.reject(new Error('transition transport unavailable'))
            }
        };

        await switcher.selectTheme(dark, {clientX: 42, clientY: 84});

        expect(reveal).toEqual([{delay: 100, reveal: {x: 42, y: 84}, windowId: host.windowId}]);
        expect(host.getTheme()).toBe(dark);
        expect(switcher.ariaLabel).toBe('Switch to Neo Light');
        expect(switcher.text).toBe('Switch to Neo Light')
    });

    test('keeps the newer host theme when a decorative reveal is still pending', async () => {
        let finish, started;

        const revealing = new Promise(resolve => {started = resolve});

        Neo.main.DomAccess = {
            ...originalDomAccess,
            startViewTransition() {
                started();
                return new Promise(resolve => {finish = resolve})
            }
        };

        const pending = switcher.selectTheme(dark, {clientX: 32, clientY: 12});

        // The reveal starts once the chosen theme is in
        await revealing;
        host.theme = classic;
        finish(true);
        await pending;

        expect(host.getTheme()).toBe(classic)
    });

    test('applies the selected theme without a reveal when reduced motion is enabled', async () => {
        let calls = 0;
        Neo.config.prefersReducedMotion = true;
        Neo.main.DomAccess = {
            ...originalDomAccess,
            startViewTransition() {
                calls++;
                return Promise.resolve(true)
            }
        };

        await switcher.selectTheme(dark);

        expect(host.getTheme()).toBe(dark);
        expect(calls).toBe(0)
    })
});

test('refreshes workspace theme labels in the trigger and menu while retaining built-in names', async () => {
    const host     = Neo.create(Container, {appName, theme: studio}),
          switcher = Neo.create(ThemeSwitcher, {appName, target: host, themeLabels: {[studio]: 'Atlas Preview'}}),
          choices  = () => switcher.menuList.store.items.map(({id, text}) => [id, text]);

    try {
        await switcher.menuListReady;

        expect(switcher.ariaLabel).toBe('Theme: Atlas Preview');
        expect(switcher.text).toBe('Atlas Preview');
        expect(choices()).toEqual([[light, 'Neo Light'], [dark, 'Neo Dark'], [classic, 'Classic Dark'], [studio, 'Atlas Preview']]);

        switcher.themeLabels = {[light]: 'Day shift', [studio]: 'Atlas Night'};
        await switcher.menuListReady;

        expect(switcher.ariaLabel).toBe('Theme: Atlas Night');
        expect(switcher.text).toBe('Atlas Night');
        expect(choices()).toEqual([[light, 'Day shift'], [dark, 'Neo Dark'], [classic, 'Classic Dark'], [studio, 'Atlas Night']]);
        expect(host.getTheme()).toBe(studio)
    } finally {
        switcher.destroy();
        host.destroy()
    }
});

/**
 * A choice whose theme the window lacks waits for its load before the reveal starts: the reveal captures the old
 * screen, and the commit has to land inside its delay. The arms hold the loads (`holdThemeLoads`) and record the
 * reveals and the body-theme publications, the surface an open Toast paints on.
 */
test('reads its action and its menu name from the locale catalog, again when the locale changes', async () => {
    const host = Neo.create(Container, {
              appName,
              theme         : light,
              localeProvider: {
                  catalogs: {de: {
                      'neo.button.themeSwitcher.current' : 'Design: {theme}',
                      'neo.button.themeSwitcher.switchTo': '{theme} anwenden'
                  }},
                  locale: 'en'
              },
              items: [{module: ThemeSwitcher, themes: [light, dark]}]
          }),
          switcher = host.items[0];

    try {
        switcher.target = host;
        expect(switcher.text).toBe('Switch to Neo Dark');

        host.localeProvider.locale = 'de';
        await expect.poll(() => switcher.text).toBe('Neo Dark anwenden');
        expect(switcher.ariaLabel).toBe('Neo Dark anwenden');

        switcher.themes = null;
        expect(switcher.text).toBe('Neo Light');
        expect(switcher.ariaLabel).toBe('Design: Neo Light')
    } finally {
        host.destroy()
    }
});

test.describe('ThemeSwitcher with themes loaded on demand', () => {
    const windowId = 1;

    let bodyThemes, held, originalDomAccess, reducedMotion, reveals, switcher, viewport;

    test.beforeEach(() => {
        bodyThemes        = [];
        reveals           = [];
        originalDomAccess = Neo.main.DomAccess;
        reducedMotion     = Neo.config.prefersReducedMotion;

        Neo.config.prefersReducedMotion = false;

        Neo.main.DomAccess = {
            ...originalDomAccess,
            applyBodyCls() {},
            setBodyCls(data) {
                bodyThemes.push(...data.add);
                return Promise.resolve()
            },
            startViewTransition(data) {
                reveals.push(data);
                return Promise.resolve(true)
            }
        };

        held     = holdThemeLoads([light]);
        viewport = Neo.create(Viewport, {appName, theme: light, windowId, items: [{module: TextField, reference: 'note'}]});
        switcher = Neo.create(ThemeSwitcher, {appName, target: viewport, themes: [light, dark], windowId})
    });

    test.afterEach(() => {
        switcher.destroy();
        viewport.destroy();
        held.release();
        Neo.main.DomAccess = originalDomAccess;
        Neo.config.prefersReducedMotion = reducedMotion
    });

    test('starts the reveal once the chosen theme is in, and marks the choice while it loads', async () => {
        const choosing = switcher.selectTheme(dark, {clientX: 42, clientY: 84});

        await settle();

        expect(reveals, 'no reveal while the sheets load').toEqual([]);
        expect(viewport.theme).toBe(light);
        expect(switcher.loadingTheme).toBe(dark);
        expect(switcher.vdom['aria-busy']).toBe('true');

        held.loads[0].finish();
        await choosing;

        expect(reveals).toEqual([{delay: 100, reveal: {x: 42, y: 84}, windowId}]);
        expect(viewport.theme).toBe(dark);
        expect(switcher.loadingTheme).toBeNull();
        expect(switcher.vdom['aria-busy']).toBeFalsy()
    });

    test('a choice the painted theme supersedes never reveals, and leaves the screen, a typed note and the toast surface on it', async () => {
        const note = viewport.getReference('note');

        note.value = 'Ship on Friday';
        bodyThemes.length = 0;

        const toDark = switcher.selectTheme(dark);

        await settle();

        const toLight = switcher.selectTheme(light);

        expect(switcher.loadingTheme, 'choosing the painted theme ends the wait').toBeNull();

        held.loads[0].finish();
        await Promise.all([toDark, toLight]);

        expect(viewport.theme).toBe(light);
        expect(viewport.getTheme()).toBe(light);
        expect(switcher.activeTheme).toBe(light);
        expect(note.value).toBe('Ship on Friday');
        expect(note.getTheme()).toBe(light);
        expect(bodyThemes, 'the body never names the superseded theme').not.toContain(dark);
        expect(reveals).toEqual([])
    });

    test('a new target ends the pending choice and its mark, on the trigger and in the menu', async () => {
        const next = Neo.create(Container, {appName, theme: light, windowId}),
              menu = Neo.create(ThemeSwitcher, {appName, target: viewport, themes: [light, dark, classic], windowId}),
              busy = () => menu.menuList.store.items.filter(record =>
                  menu.menuList.getReference('results').choiceState(record.id)['aria-busy'] === 'true').length;

        try {
            await menu.menuListReady;

            const choosing = menu.selectTheme(dark);

            await settle();

            expect(menu.loadingTheme).toBe(dark);
            expect(busy(), 'the loading row is marked').toBe(1);

            menu.target = next;

            expect(menu.loadingTheme, 'the new target loads nothing').toBeNull();
            expect(menu.vdom['aria-busy']).toBeFalsy();
            expect(busy()).toBe(0);

            held.loads[0].finish();
            await choosing;

            expect(viewport.theme, 'the old target keeps its theme').toBe(light);
            expect(next.theme).toBe(light);
            expect(menu.loadingTheme).toBeNull();
            expect(menu.vdom['aria-busy']).toBeFalsy();
            expect(busy()).toBe(0);
            expect(reveals).toEqual([])
        } finally {
            menu.destroy();
            next.destroy()
        }
    });

    test('a failed load keeps the painted choice, and choosing the theme again retries it', async () => {
        const choosing = switcher.selectTheme(dark);

        await settle();
        held.loads[0].fail(new Error('sheet unreachable'));
        await choosing;

        expect(viewport.theme).toBe(light);
        expect(switcher.activeTheme).toBe(light);
        expect(switcher.loadingTheme).toBeNull();
        expect(reveals).toEqual([]);

        const retry = switcher.selectTheme(dark);

        await settle();
        held.loads[1].finish();
        await retry;

        expect(viewport.theme).toBe(dark)
    });
});

test('resolves all 33 built-in theme classes to their canonical display names', () => {
    const expected = {
        'neo-theme-neo-light'       : 'Neo Light',
        'neo-theme-neo-dark'        : 'Neo Dark',
        'neo-theme-light'           : 'Classic Light',
        'neo-theme-dark'            : 'Classic Dark',
        'neo-theme-cyberpunk'       : 'Cyberpunk',
        'neo-theme-material-light'  : 'Material Light',
        'neo-theme-material-dark'   : 'Material Dark',
        'neo-theme-blue-slate-light': 'Blue Slate Light',
        'neo-theme-blue-slate-dark' : 'Blue Slate Dark',
        'neo-theme-teal-alloy-light': 'Teal Alloy Light',
        'neo-theme-teal-alloy-dark' : 'Teal Alloy Dark',
        'neo-theme-emmy-light'      : 'Amber Thread Light',
        'neo-theme-emmy-dark'       : 'Amber Thread Dark',
        'neo-theme-julia-light'     : 'Campanile Light',
        'neo-theme-julia-dark'      : 'Campanile Dark',
        'neo-theme-sophie-light'    : 'Copper Threshold Light',
        'neo-theme-sophie-dark'     : 'Copper Threshold Dark',
        'neo-theme-euclid-light'    : 'Margin Rule Light',
        'neo-theme-euclid-dark'     : 'Margin Rule Dark',
        'neo-theme-maryam-light'    : 'Floor Sheet Light',
        'neo-theme-maryam-dark'     : 'Floor Sheet Dark',
        'neo-theme-clio-light'      : 'In Order Light',
        'neo-theme-clio-dark'       : 'In Order Dark',
        'neo-theme-mnemosyne-light' : 'Kept Knot Light',
        'neo-theme-mnemosyne-dark'  : 'Kept Knot Dark',
        'neo-theme-grace-light'     : 'Moth Light',
        'neo-theme-grace-dark'      : 'Moth Light Dark',
        'neo-theme-vega-light'      : 'Seam and Sprig Light',
        'neo-theme-vega-dark'       : 'Seam and Sprig Dark',
        'neo-theme-ada-light'       : 'Two Pans Light',
        'neo-theme-ada-dark'        : 'Two Pans Dark',
        'neo-theme-overprint-light' : 'Overprint Light',
        'neo-theme-overprint-dark'  : 'Overprint Dark'
    };

    const host     = Neo.create(Container, {appName, theme: light}),
          switcher = Neo.create(ThemeSwitcher, {appName, target: host});

    try {
        expect(Object.keys(expected)).toHaveLength(33);

        for (const [themeId, label] of Object.entries(expected)) {
            expect(switcher.getThemeLabel(themeId)).toBe(label);
        }
    } finally {
        switcher.destroy();
        host.destroy()
    }
});

/**
 * @summary Lets a settled load run its continuations.
 * @returns {Promise<void>}
 */
function settle() {
    return new Promise(resolve => setTimeout(resolve))
}
