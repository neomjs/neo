import {setup} from '../../../setup.mjs';

setup({
    appConfig       : {name: 'MainStylesheetUnit'},
    mockLocalStorage: false,
    mockMain        : false,
    neoConfig       : {unitTestMode: true}
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';

/*
    `src/main/addon/Stylesheet.mjs` statically imports `src/main/DomAccess.mjs`, an eager singleton
    whose constructor attaches `document` listeners. In a reused worker that has not yet evaluated
    `DomAccess.mjs`, `setup.mjs`'s plain-object `Neo.main.DomAccess` and `Neo.main.addon.Stylesheet`
    stubs collide with `unitTestMode`'s namespace guard. Provide the `EventTarget` document before
    import, clear non-singleton stubs only during module evaluation, and immediately restore the
    harness slots; per-test hooks then scope `globalThis.document` across all `describe` blocks.
*/
const
    importDocument     = globalThis.document,
    previousDomAccess  = Neo.main?.DomAccess,
    previousStylesheet = Neo.main?.addon?.Stylesheet,
    documentRef        = new EventTarget(),
    createdLinks       = [];

// real EventTargets so the spec drives the addon's own listeners through genuine dispatch
documentRef.createElement = () => {
    const link = new EventTarget();

    createdLinks.push(link);
    return link
};
documentRef.head    = {appendChild: () => {}};
documentRef.baseURI = 'https://neo.test/apps/portal/index.html';
globalThis.document = documentRef;

if (previousDomAccess && previousDomAccess.className !== 'Neo.main.DomAccess') {
    delete Neo.main.DomAccess
}
if (previousStylesheet && previousStylesheet.className !== 'Neo.main.addon.Stylesheet') {
    delete Neo.main.addon.Stylesheet
}

const {default: Stylesheet} = await import('../../../../../src/main/addon/Stylesheet.mjs');

previousDomAccess  === undefined ? delete Neo.main.DomAccess        : Neo.main.DomAccess        = previousDomAccess;
previousStylesheet === undefined ? delete Neo.main.addon.Stylesheet : Neo.main.addon.Stylesheet = previousStylesheet;
importDocument     === undefined ? delete globalThis.document       : globalThis.document       = importDocument;

let savedDocument;

test.beforeEach(() => {
    savedDocument       = globalThis.document;
    globalThis.document = documentRef;
    createdLinks.length = 0
});

test.afterEach(() => {
    createdLinks.length = 0;
    savedDocument === undefined ? delete globalThis.document : globalThis.document = savedDocument
});

/**
 * @summary The settlement contract of `createStyleSheet`: a load failure must NAME its href.
 *
 * The error listener used to reject bare, so a 404'd theme file surfaced as
 * `unhandled rejection: undefined` — reasonless at every consumer. Both settlement paths are
 * driven through the link's real event dispatch so the instrument owns the seam it certifies.
 */
test.describe('Neo.main.addon.Stylesheet#createStyleSheet', () => {
    // Direct prototype invocation: the method reads only `document` and `Neo.config`, while the
    // addon's construct runs the full theme bootstrap, which needs a real app environment. The
    // seam under test is the method's settlement contract, not the boot sequence.
    const createStyleSheet = data => Stylesheet.prototype.createStyleSheet.call(null, data);

    test('a failed load rejects with an Error naming the requested href', async () => {
        const
            href    = 'https://cdn.test/theme-neo-dark.css',
            promise = createStyleSheet({href}),
            link    = createdLinks.at(-1);

        expect(link.href).toBe(href);

        link.dispatchEvent(new Event('error'));

        const reason = await promise.catch(e => e);

        expect(reason).toBeInstanceOf(Error);
        expect(reason.message).toContain(href)
    });

    test('the positive control: a successful load resolves', async () => {
        const promise = createStyleSheet({href: 'https://cdn.test/theme-neo-light.css'});

        createdLinks.at(-1).dispatchEvent(new Event('load'));

        await expect(promise).resolves.toBeUndefined()
    });
});

test.describe('Neo.main.addon.Stylesheet map-driven loading and variable updates', () => {
    let originalConfig;

    test.beforeEach(() => {
        originalConfig          = Neo.clone(Neo.config, true);
        globalThis.document     = documentRef;
        documentRef.styleSheets = []
    });

    test.afterEach(() => {
        createdLinks.length = 0;

        // Mutate in place so cached module references (`const NeoConfig = Neo.config`) stay attached
        Object.keys(Neo.config).forEach(key => {
            if (!Object.hasOwn(originalConfig, key)) {
                delete Neo.config[key]
            }
        });
        Object.assign(Neo.config, originalConfig)
    });

    test('addThemeFiles requests src, theme-base, and a dual-scheme folder once each, warning once on an unmapped class', async () => {
        const warnings = [],
              origWarn = console.warn;

        console.warn = msg => warnings.push(msg);

        try {
            Object.assign(Neo.config, {
                appPath    : 'apps/portal/app.mjs',
                basePath   : '../../',
                environment: 'development',
                themes     : ['neo-theme-neo-dark', 'neo-theme-neo-light', 'neo-theme-unmapped']
            });

            const instance = Object.create(Stylesheet.prototype);

            instance.themeMap       = {
                'neo-theme-neo-dark' : ['theme-neo'],
                'neo-theme-neo-light': ['theme-neo']
            };
            instance.unmappedThemes     = new Set();
            instance.pendingStyleSheets = new Map();
            instance.createStyleSheet = ({href}) => {
                createdLinks.push({href});
                documentRef.styleSheets.push({href});
                return Promise.resolve()
            };

            await instance.addThemeFiles({
                className: 'Neo.Global',
                folders  : ['src', 'theme-base', 'theme-dark', 'theme-neo']
            });

            await instance.addThemeFiles({
                className: 'Neo.button.Base',
                folders  : ['src', 'theme-base', 'theme-dark', 'theme-neo']
            });

            expect(createdLinks.map(l => l.href)).toEqual([
                '../../dist/development/css/src/Global.css',
                '../../dist/development/css/theme-base/Global.css',
                '../../dist/development/css/theme-neo/Global.css',
                '../../dist/development/css/src/button/Base.css',
                '../../dist/development/css/theme-base/button/Base.css',
                '../../dist/development/css/theme-neo/button/Base.css'
            ]);

            expect(warnings).toHaveLength(1);
            expect(warnings[0]).toContain('neo-theme-unmapped')
        } finally {
            console.warn = origWarn
        }
    });

    test('setCssVariable skips null-href style sheets, walks layer blocks, and updates mapped folders per scheme', () => {
        const makeRule = (selectorText, vars) => {
            const store = new Map(Object.entries(vars));

            return {
                selectorText,
                style: {
                    getPropertyValue: key => store.get(key) ?? '',
                    setProperty     : (key, value, priority) => store.set(key, priority ? `${value} !${priority}` : value)
                },
                store
            }
        };

        const neoLightRule = makeRule('.neo-theme-neo-light', {'--probe-color': '#ffffff'}),
              neoDarkRule  = makeRule('.neo-theme-neo-dark',  {'--probe-color': '#000000'}),
              classicRule  = makeRule(':root .neo-theme-dark', {'--probe-color': '#323232'});

        documentRef.styleSheets = [
            // Runtime-inserted <style> element whose href is null
            {
                href    : null,
                cssRules: [makeRule('.dynamic', {'--probe-color': '#999999'})]
            },
            // Shared folder serving both Neo schemes inside an @layer block
            {
                href    : 'https://cdn.test/dist/development/css/theme-neo/Global.css',
                cssRules: [{
                    cssRules: [neoLightRule, neoDarkRule]
                }]
            },
            // Classic theme inside an @layer block
            {
                href    : 'https://cdn.test/dist/development/css/theme-dark/Global.css',
                cssRules: [{
                    cssRules: [classicRule]
                }]
            }
        ];

        const instance = Object.create(Stylesheet.prototype);

        instance.themeMap       = {
            'neo-theme-dark'     : ['theme-dark'],
            'neo-theme-neo-dark' : ['theme-neo'],
            'neo-theme-neo-light': ['theme-neo']
        };
        instance.unmappedThemes = new Set();

        expect(instance.setCssVariable({key: 'probe-color', theme: 'neo-theme-neo-dark',  value: '#112233'})).toBe(true);
        expect(instance.setCssVariable({key: '--probe-color', theme: 'neo-theme-neo-light', value: '#ddeeff'})).toBe(true);
        expect(instance.setCssVariable({key: '--probe-color', theme: 'neo-theme-dark',      value: '#445566'})).toBe(true);
        expect(instance.setCssVariable({key: '--undeclared',  theme: 'neo-theme-neo-dark',  value: '#000000'})).toBe(false);

        expect(neoDarkRule.store.get('--probe-color')).toBe('#112233');
        expect(neoLightRule.store.get('--probe-color')).toBe('#ddeeff');
        expect(classicRule.store.get('--probe-color')).toBe('#445566')
    });
});

/**
 * @summary `addThemeFiles` requests each sheet once per resolved URL.
 *
 * Theme hrefs are relative (`../../dist/development/css/…` in development, `../../css/…` in the dist modes), while a
 * browser lists a loaded sheet under its absolute URL. These cases list sheets the way a browser does, resolving the
 * requested href against the document, and drive concurrent and failed requests through the addon's own request path.
 */
/**
 * @summary A window's boot preloads the faces its first theme sets text in: the `sans` and `display`
 * files `theme-map.json` lists for the body's theme, once each, never `mono`.
 */
test.describe('Neo.main.addon.Stylesheet preloads the faces of the theme a window paints first', () => {
    const plexSans = 'resources/fonts/ibm-plex-sans/ibm-plex-sans-latin.woff2',
          fonts    = {
              'neo-theme-grace-dark': {
                  display: [plexSans],
                  mono   : ['resources/fonts/ibm-plex-mono/ibm-plex-mono-latin-400.woff2'],
                  sans   : [plexSans]
              },
              'neo-theme-neo-dark': {sans: ['resources/fonts/source-sans-3/source-sans-3-latin.woff2']}
          },
          addon    = () => Object.assign(Object.create(Stylesheet.prototype), {preloadedFaces: new Set()}),
          links    = () => createdLinks.map(({as, crossOrigin, href, rel, type}) => ({as, crossOrigin, href, rel, type}));

    let originalConfig;

    test.beforeEach(() => {
        originalConfig = Neo.clone(Neo.config, true);

        Object.assign(Neo.config, {appPath: 'apps/portal/app.mjs', basePath: '../../', environment: 'development'})
    });

    test.afterEach(() => {
        Object.keys(Neo.config).forEach(key => {
            Object.hasOwn(originalConfig, key) || delete Neo.config[key]
        });
        Object.assign(Neo.config, originalConfig)
    });

    test('setThemeMap stamps the App-worker startTheme onto document.body once and preloads its text face without mono', () => {
        const classes  = new Set(),
              instance = addon();

        documentRef.body = {
            classList: {
                add              : cls => classes.add(cls),
                [Symbol.iterator]: () => classes.values()
            }
        };

        try {
            instance.setThemeMap({fonts, startTheme: 'neo-theme-grace-dark', themes: {}});
            instance.setThemeMap({fonts, startTheme: 'neo-theme-neo-dark',   themes: {}});

            expect([...classes]).toEqual(['neo-theme-grace-dark']);
            expect(links()).toEqual([
                {
                    as         : 'font',
                    crossOrigin: 'anonymous',
                    href       : `https://neo.test/dist/development/${plexSans}`,
                    rel        : 'preload',
                    type       : 'font/woff2'
                },
                {
                    as         : 'font',
                    crossOrigin: 'anonymous',
                    href       : 'https://neo.test/dist/development/resources/fonts/source-sans-3/source-sans-3-latin.woff2',
                    rel        : 'preload',
                    type       : 'font/woff2'
                }
            ]);

            instance.setThemeMap({fonts, startTheme: 'neo-theme-grace-dark', themes: {}});
            expect(links()).toHaveLength(2)
        } finally {
            delete documentRef.body
        }
    });

    test('setThemeMap skips body stamping under SSR while still preloading faces', () => {
        const classes  = new Set(),
              instance = addon();

        Neo.config.useSSR = true;
        documentRef.body  = {
            classList: {
                add              : cls => classes.add(cls),
                [Symbol.iterator]: () => classes.values()
            }
        };

        try {
            instance.setThemeMap({fonts, startTheme: 'neo-theme-grace-dark', themes: {}});

            expect([...classes]).toEqual([]);
            expect(links()).toHaveLength(1)
        } finally {
            delete documentRef.body
        }
    });

    test('a theme naming no shipped face, a blank startTheme and a missing startTheme preload nothing', () => {
        for (const startTheme of ['neo-theme-light', '', null, undefined]) {
            addon().setThemeMap({fonts, startTheme, themes: {}})
        }

        expect(links()).toEqual([])
    })
});

test.describe('Neo.main.addon.Stylesheet requests each sheet once per resolved URL', () => {
    const data  = {className: 'Neo.button.Base', folders: ['src', 'theme-base', 'theme-neo']},
          modes = [
              {environment: 'development',      basePath: '../../',       baseURI: 'https://neo.test/apps/portal/index.html'},
              {environment: 'dist/esm',         basePath: '../../../../', baseURI: 'https://neo.test/dist/esm/apps/portal/index.html'},
              {environment: 'dist/development', basePath: '../../../../', baseURI: 'https://neo.test/dist/development/apps/portal/index.html'},
              {environment: 'dist/production',  basePath: '../../../../', baseURI: 'https://neo.test/dist/production/apps/portal/index.html'}
          ];

    let originalBaseURI, originalConfig;

    /**
     * @summary An addon instance that loads `neo-theme-neo-light`, with `createStyleSheet` replaced by `create`.
     * @param {Function} create Receives `{href}` and returns the request's promise
     * @returns {Neo.main.addon.Stylesheet}
     */
    const createInstance = create => {
        const instance = Object.create(Stylesheet.prototype);

        instance.themeMap           = {'neo-theme-neo-light': ['theme-neo']};
        instance.unmappedThemes     = new Set();
        instance.pendingStyleSheets = new Map();
        instance.createStyleSheet   = create;

        return instance
    };

    /**
     * @summary Lists a loaded sheet the way a browser does: under its absolute URL.
     * @param {String} href The href the link was created with
     */
    const listSheet = href => documentRef.styleSheets.push({href: new URL(href, documentRef.baseURI).href});

    test.beforeEach(() => {
        originalBaseURI         = documentRef.baseURI;
        originalConfig          = Neo.clone(Neo.config, true);
        globalThis.document     = documentRef;
        documentRef.styleSheets = [];

        Object.assign(Neo.config, {appPath: 'apps/portal/app.mjs', basePath: '../../', environment: 'development', themes: ['neo-theme-neo-light']})
    });

    test.afterEach(() => {
        documentRef.baseURI = originalBaseURI;

        // Mutate in place so cached module references (`const NeoConfig = Neo.config`) stay attached
        Object.keys(Neo.config).forEach(key => {
            if (!Object.hasOwn(originalConfig, key)) {
                delete Neo.config[key]
            }
        });
        Object.assign(Neo.config, originalConfig)
    });

    for (const {basePath, baseURI, environment} of modes) {
        test(`a sheet the document already lists is not requested again (${environment})`, async () => {
            const requested = [],
                  instance  = createInstance(({href}) => {
                      requested.push(href);
                      listSheet(href);
                      return Promise.resolve()
                  });

            Object.assign(Neo.config, {basePath, environment});
            documentRef.baseURI = baseURI;

            await instance.addThemeFiles(data);

            expect(requested).toHaveLength(3);
            // the requested hrefs are relative: only resolving them can find the listed sheets
            expect(requested.every(href => href.startsWith('../'))).toBe(true);

            await instance.addThemeFiles(data);

            expect(requested).toHaveLength(3)
        })
    }

    test('two concurrent requests for one sheet append one link, and both settle when it loads', async () => {
        const held     = [],
              instance = createInstance(({href}) => new Promise(resolve => held.push({href, resolve}))),
              first    = instance.addThemeFiles(data),
              second   = instance.addThemeFiles(data);

        expect(held.map(({href}) => href)).toEqual([
            '../../dist/development/css/src/button/Base.css',
            '../../dist/development/css/theme-base/button/Base.css',
            '../../dist/development/css/theme-neo/button/Base.css'
        ]);

        held.forEach(({href, resolve}) => {
            listSheet(href);
            resolve()
        });

        await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined])
    });

    test('a sheet whose load failed is requested again by the next call, and only that sheet', async () => {
        let failed = false;

        const requested = [],
              instance  = createInstance(({href, removeOnError}) => {
                  requested.push(href);

                  if (!failed && href.includes('/theme-neo/')) {
                      failed = true;
                      // as Chromium does: the failed link's empty sheet stays listed unless the link is removed
                      removeOnError || listSheet(href);
                      return Promise.reject(new Error(`Stylesheet failed to load: ${href}`))
                  }

                  listSheet(href);
                  return Promise.resolve()
              });

        await expect(instance.addThemeFiles(data)).rejects.toThrow('/theme-neo/');
        expect(requested).toHaveLength(3);

        await instance.addThemeFiles(data);

        expect(requested).toHaveLength(4);
        expect(requested[3]).toBe('../../dist/development/css/theme-neo/button/Base.css')
    });

    test('recognizes dev-reloaded stylesheets by canonical URL without appending a duplicate link', async () => {
        const canonicalHref = '../../dist/development/css/theme-neo/button/Base.css',
              canonicalUrl  = new URL(canonicalHref, document.baseURI).href,
              reloadedUrl   = `${canonicalUrl}?_neo_reload=1700000000000-1`,
              requested     = [],
              instance      = createInstance(({href}) => {
                  requested.push(href);
                  return Promise.resolve()
              });

        // Case 1: ownerNode carries data-neo-canonical-href (set by devReloadClient)
        documentRef.styleSheets = [{
            href     : reloadedUrl,
            ownerNode: {getAttribute: name => name === 'data-neo-canonical-href' ? canonicalUrl : null}
        }];
        expect(instance.hasStyleSheet(canonicalHref)).toBe(true);
        await instance.loadStyleSheet(canonicalHref);
        expect(requested).toEqual([])
    });
});
