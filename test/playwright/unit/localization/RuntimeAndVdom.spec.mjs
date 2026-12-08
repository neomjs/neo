import {setup} from '../../setup.mjs';

const appName = 'LocalizationRuntimeUnitTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        environment            : 'development',
        locale                 : 'en-US',
        unitTestMode           : true,
        useDomApiRenderer      : false,
        useVdomWorker          : false
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Catalog            from '../../../../src/localization/Catalog.mjs';
import Component          from '../../../../src/component/Base.mjs';
import Container          from '../../../../src/container/Base.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import LocaleProvider     from '../../../../src/localization/Provider.mjs';
import StringFromVnode    from '../../../../src/vdom/util/StringFromVnode.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import '../../../../src/manager/Instance.mjs';

/**
 * Recursively checks whether any plain object in a VDOM/VNode/payload tree owns an `i18n` key.
 * @param {*} value
 * @returns {Boolean}
 */
function hasAnyI18nKey(value) {
    if (!value || typeof value !== 'object') {
        return false
    }

    if (Array.isArray(value)) {
        return value.some(item => hasAnyI18nKey(item))
    }

    if (Object.hasOwn(value, 'i18n')) {
        return true
    }

    return Object.values(value).some(child => hasAnyI18nKey(child))
}

class LocalizedSampleControl extends Component {
    static i18n = {
        'test.control.title': {
            context: 'Heading for the sample localized control',
            default: 'Sample title'
        },
        'test.control.count': {
            context: 'Number of matching bookings in the sample control',
            default: {
                one  : '{count} booking',
                other: '{count} bookings'
            },
            params : ['count']
        }
    }

    static config = {
        className: 'Test.Unit.Localization.LocalizedSampleControl',
        ntype    : 'test-unit-localized-sample-control',
        localized: true,
        _vdom    : {
            tag: 'section',
            cn : [{
                tag : 'h2',
                flag: 'heading',
                i18n: {
                    text        : 'test.control.title',
                    'aria-label': 'test.control.title'
                }
            }, {
                tag : 'span',
                flag: 'counter',
                i18n: {
                    text  : 'test.control.count',
                    params: {count: 1}
                }
            }]
        }
    }

    localeChangeCount = 0

    onLocaleChange(payload) {
        this.localeChangeCount++;
        super.onLocaleChange(payload)
    }
}
LocalizedSampleControl = Neo.setupClass(LocalizedSampleControl);

test.describe('Neo.localization.Catalog, Provider & App-Worker VDOM i18n boundary (#23255)', () => {
    let runId = 0;

    test.beforeEach(() => {
        runId++;
        Catalog.clearEngineCatalogs();
        Catalog.unregisterDefaults(['test.control.title', 'test.control.count', 'test.engine.label', 'test.engine.greeting']);
        Neo.config.environment       = 'development';
        Neo.config.locale            = 'en-US';
        Neo.config.useDomApiRenderer = false;
        Neo.config.useVdomWorker     = false
    });

    test.afterEach(() => {
        Catalog.clearEngineCatalogs();
        Catalog.unregisterDefaults(['test.control.title', 'test.control.count', 'test.engine.label', 'test.engine.greeting']);
        Neo.config.environment       = 'development';
        Neo.config.locale            = 'en-US';
        Neo.config.useDomApiRenderer = false;
        Neo.config.useVdomWorker     = false
    });

    test('AC-1: plain-dictionary catalogs, {param} interpolation, translator context, Intl.PluralRules, and dev/prod missing-key warnings', () => {
        Catalog.registerDefaults({
            'test.engine.greeting': {
                context: 'Greeting displayed in the booking header',
                default: 'Hello {name}'
            }
        }, 'Test.Unit.Localization.Owner');

        const manifest = Catalog.getManifest().filter(entry => entry.id === 'test.engine.greeting');
        expect(manifest).toEqual([{
            context: 'Greeting displayed in the booking header',
            default: 'Hello {name}',
            id     : 'test.engine.greeting',
            owner  : 'Test.Unit.Localization.Owner',
            params : ['name']
        }]);

        // Target-locale Intl.PluralRules validation (fr-CA includes 'many' alongside 'one' and 'other')
        expect(Catalog.getPluralCategories('fr-CA')).toEqual(expect.arrayContaining(['one', 'many', 'other']));

        const validFrCa = Catalog.validateCatalog('fr-CA', {
            'app.booking.count': {
                many : '{count} de réservations',
                one  : '{count} réservation',
                other: '{count} réservations'
            }
        });
        expect(validFrCa.valid).toBe(true);
        expect(validFrCa.issues).toEqual([]);

        const invalidEn = Catalog.validateCatalog('en', {
            'app.broken.missingOther': {one: '{count} item'},
            'app.broken.badCategory' : {few: '{count} items', other: '{count} items'}
        });
        expect(invalidEn.valid).toBe(false);
        expect(invalidEn.issues.map(i => i.code)).toEqual(expect.arrayContaining([
            'I18N_PLURAL_MISSING_OTHER',
            'I18N_PLURAL_INVALID_CATEGORY'
        ]));

        const diagnostics = [],
              warnings    = [],
              origWarn    = console.warn;

        console.warn = (...args) => warnings.push(args);

        const provider = Neo.create(LocaleProvider, {
            catalogs: {
                'fr_ca': {
                    'app.booking.count': {
                        one  : '{count} réservation',
                        other: '{count} réservations'
                    },
                    'app.booking.formatted': {
                        one  : '{number} nuit',
                        other: '{number} nuits'
                    },
                    'app.booking.missingOther': {
                        one: 'Une seule'
                    },
                    'app.positional': 'Bad {0} token'
                }
            },
            diagnosticHandler: d => diagnostics.push(d),
            locale           : 'fr_ca'
        });

        try {
            // Locale normalized and global Neo.config.locale never mutated
            expect(provider.getLocale()).toBe('fr-CA');
            expect(Neo.config.locale).toBe('en-US');

            // Plural selection with 'other' fallback when fr-CA 'many' (1_000_000) is omitted
            expect(provider.t('app.booking.count', {count: 1})).toBe('1 réservation');
            expect(provider.t('app.booking.count', {count: 5})).toBe('5 réservations');
            expect(provider.t('app.booking.count', {count: 1000000})).toBe('1000000 réservations');

            // Explicit plural count combined with formatted params via the 2-argument options object form
            expect(provider.t('app.booking.formatted', {count: 1, params: {number: '1'}})).toBe('1 nuit');
            expect(provider.t('app.booking.formatted', {count: 5, params: {number: '5'}})).toBe('5 nuits');

            const sampleComp = Neo.create(Component, {appName, localeProvider: provider});
            try {
                expect(sampleComp.t('app.booking.formatted', {count: 1, params: {number: '1'}})).toBe('1 nuit');
                expect(sampleComp.t('app.booking.formatted', {count: 5, params: {number: '5'}})).toBe('5 nuits')
            } finally {
                sampleComp.destroy()
            }

            // Missing 'other' warns in dev without throwing
            expect(provider.t('app.booking.missingOther', {count: 2})).toBe('Une seule');
            expect(diagnostics.some(d => d.code === 'I18N_PLURAL_MISSING_OTHER')).toBe(true);

            // Named interpolation + missing param + positional token warnings without throwing
            expect(provider.t('test.engine.greeting', {name: 'Ada'})).toBe('Hello Ada');
            expect(provider.t('test.engine.greeting', {})).toBe('Hello {name}');
            expect(provider.t('app.positional', {0: 'ignored'})).toBe('Bad {0} token');
            expect(diagnostics.some(d => d.code === 'I18N_MISSING_PARAM' && d.param === 'name')).toBe(true);
            expect(diagnostics.some(d => d.code === 'I18N_POSITIONAL_PARAM')).toBe(true);

            // Missing key emits structured dev console.warn once and returns safe fallback without throwing
            warnings.length = 0;
            expect(provider.t('app.nonexistent.key')).toBe('app.nonexistent.key');
            expect(provider.t('app.nonexistent.key')).toBe('app.nonexistent.key');
            expect(warnings.length).toBe(1);
            expect(warnings[0][1]).toMatchObject({
                code  : 'I18N_MISSING_KEY',
                key   : 'app.nonexistent.key',
                locale: 'fr-CA'
            });

            // Production suppresses console.warn by default while keeping safe non-throwing fallback & opt-in handler
            Neo.config.environment = 'production';
            warnings.length        = 0;
            const prodDiagsBefore = diagnostics.length;

            expect(provider.t('app.prod.missing.key')).toBe('app.prod.missing.key');
            expect(warnings.length).toBe(0);
            expect(diagnostics.length).toBe(prodDiagsBefore + 1);
            expect(diagnostics.at(-1).code).toBe('I18N_MISSING_KEY')
        } finally {
            console.warn = origWarn;
            provider.destroy()
        }
    });

    test('AC-2: exact six-level fallback precedence (override > app exact > app base > engine exact > engine base > owner default)', () => {
        Catalog.registerDefaults({
            'test.engine.label': {
                context: 'Button label in precedence chain test',
                default: 'L6 Owner Default'
            }
        }, 'Test.Unit.Localization.Precedence');

        Catalog.registerEngineCatalog('de',    {'test.engine.label': 'L5 Engine Base (de)',  'test.engine.untouched': 'Engine DE Untouched'});
        Catalog.registerEngineCatalog('de-AT', {'test.engine.label': 'L4 Engine Exact (de-AT)'});

        const provider = Neo.create(LocaleProvider, {
            catalogs: {
                de     : {'test.engine.label': 'L3 App Base (de)'},
                'de-AT': {'test.engine.label': 'L2 App Exact (de-AT)'}
            },
            locale: 'de-AT'
        });

        try {
            // Level 1: explicit instance override wins over all catalogs and survives locale switch
            let res = provider.resolveMessage('test.engine.label', {overrides: {'test.engine.label': 'L1 Override'}});
            expect(res).toMatchObject({source: 'override', value: 'L1 Override'});

            provider.locale = 'fr';
            expect(provider.t('test.engine.label', {overrides: {'test.engine.label': 'L1 Override'}})).toBe('L1 Override');
            provider.locale = 'de-AT';

            // Level 2: app exact (de-AT)
            res = provider.resolveMessage('test.engine.label');
            expect(res).toMatchObject({resolvedLocale: 'de-AT', source: 'app-exact', value: 'L2 App Exact (de-AT)'});

            // Partial app catalog leaves untouched Engine keys resolving through Engine base (Level 5)
            res = provider.resolveMessage('test.engine.untouched');
            expect(res).toMatchObject({resolvedLocale: 'de', source: 'engine-base', value: 'Engine DE Untouched'});

            // Level 3: app base (de) when app exact removed
            provider.setCatalog('de-AT', {});
            res = provider.resolveMessage('test.engine.label');
            expect(res).toMatchObject({resolvedLocale: 'de', source: 'app-base', value: 'L3 App Base (de)'});

            // Level 4: Engine exact (de-AT) when app base removed
            provider.setCatalog('de', {});
            res = provider.resolveMessage('test.engine.label');
            expect(res).toMatchObject({resolvedLocale: 'de-AT', source: 'engine-exact', value: 'L4 Engine Exact (de-AT)'});

            // Level 5: Engine base (de) when Engine exact removed
            Catalog.clearEngineCatalogs();
            Catalog.registerEngineCatalog('de', {'test.engine.label': 'L5 Engine Base (de)'});
            res = provider.resolveMessage('test.engine.label');
            expect(res).toMatchObject({resolvedLocale: 'de', source: 'engine-base', value: 'L5 Engine Base (de)'});

            // Level 6: owning class English default when Engine catalogs absent
            Catalog.clearEngineCatalogs();
            res = provider.resolveMessage('test.engine.label');
            expect(res).toMatchObject({resolvedLocale: 'en', source: 'default', value: 'L6 Owner Default'})
        } finally {
            provider.destroy()
        }
    });

    test('AC-3 & AC-6(e): per-provider Set<Component> registry excludes non-localized siblings, auto-unregisters on destroy(), and manages view lang/explicit dir', async () => {
        const root = Neo.create(Container, {
            appName,
            dir           : 'rtl',
            id            : `loc-root-${runId}`,
            localeProvider: {
                catalogs: {
                    de: {
                        'test.control.title': 'Beispieltitel',
                        'test.control.count': {one: '{count} Buchung', other: '{count} Buchungen'}
                    }
                },
                locale: 'en'
            },
            items: [{
                module: Component,
                id    : `plain-sibling-${runId}`,
                text  : 'Untranslated sibling'
            }, {
                module: LocalizedSampleControl,
                id    : `localized-child-${runId}`
            }]
        });

        const provider = root.getLocaleProvider(),
              child    = root.items[1];

        try {
            await root.initVnode();
            root.mounted = true;

            // Only participating localized component registered — non-localized sibling excluded
            expect(provider.getComponentCount()).toBe(1);
            expect(provider.getComponents()).toEqual([child]);

            // Owning view lang initialized, explicit dir preserved across locale switches
            expect(root.vdom.lang).toBe('en');
            expect(root.vdom.dir).toBe('rtl');
            expect(root.vnode.attributes.lang).toBe('en');
            expect(root.vnode.attributes.dir).toBe('rtl');

            provider.locale = 'de';
            await root.promiseUpdate();
            await child.promiseUpdate();

            expect(child.localeChangeCount).toBe(1);
            expect(root.vdom.lang).toBe('de');
            expect(root.vdom.dir).toBe('rtl');
            expect(child.vnode.childNodes[0].textContent).toBe('Beispieltitel');
            expect(child.vnode.childNodes[1].textContent).toBe('1 Buchung');

            // Provider dir: 'auto' never overrides view's independent explicit dir
            provider.dir = 'auto';
            expect(root.vdom.dir).toBe('rtl');

            // Destroying localized child auto-unregisters with 0 leaked entries
            child.destroy(true);
            expect(provider.getComponentCount()).toBe(0)
        } finally {
            !root.isDestroyed && root.destroy()
        }

        // Unset dir stays omitted (inherits host)
        const inheritingRoot = Neo.create(Container, {
            appName,
            id            : `loc-inherit-${runId}`,
            localeProvider: {locale: 'de-AT'}
        });

        try {
            await inheritingRoot.initVnode();
            expect(inheritingRoot.vdom.lang).toBe('de-AT');
            expect(Object.hasOwn(inheritingRoot.vdom, 'dir')).toBe(false);
            expect(Object.hasOwn(inheritingRoot.vnode.attributes, 'dir')).toBe(false)
        } finally {
            inheritingRoot.destroy()
        }
    });

    for (const mode of [
        {name: 'App-Worker StringRenderer', useDomApiRenderer: false, useVdomWorker: false},
        {name: 'App-Worker DomApiRenderer', useDomApiRenderer: true,  useVdomWorker: false},
        {name: 'Opt-in VDom Worker StringRenderer', useDomApiRenderer: false, useVdomWorker: true},
        {name: 'Opt-in VDom Worker DomApiRenderer', useDomApiRenderer: true,  useVdomWorker: true}
    ]) {
        test(`AC-4: VDOM i18n resolves and strips pre-handoff on mount and update (${mode.name})`, async () => {
            Neo.config.useDomApiRenderer = mode.useDomApiRenderer;
            Neo.config.useVdomWorker     = mode.useVdomWorker;

            const capturedCreatePayloads = [],
                  capturedBatchPayloads  = [],
                  origCreate             = VdomHelper.create.bind(VdomHelper),
                  origUpdateBatch        = VdomHelper.updateBatch.bind(VdomHelper);

            VdomHelper.create = opts => {
                capturedCreatePayloads.push(Neo.clone(opts, true));
                return origCreate(opts)
            };

            VdomHelper.updateBatch = batchData => {
                capturedBatchPayloads.push(Neo.clone(batchData, true));
                return origUpdateBatch(batchData)
            };

            const root = Neo.create(Container, {
                appName,
                id            : `loc-boundary-${runId}-${mode.useVdomWorker}-${mode.useDomApiRenderer}`,
                localeProvider: {
                    catalogs: {
                        de: {
                            'test.control.title': 'Deutsch Titel',
                            'test.control.count': {one: '{count} Eintrag', other: '{count} Einträge'}
                        }
                    },
                    locale: 'en'
                },
                items: [{
                    module: LocalizedSampleControl,
                    id    : `loc-boundary-child-${runId}-${mode.useVdomWorker}-${mode.useDomApiRenderer}`
                }]
            });

            const child = root.items[0];

            try {
                // Mount path (initVnode)
                const mountData = await root.initVnode();
                root.mounted = true;

                expect(capturedCreatePayloads.length).toBe(1);
                expect(hasAnyI18nKey(capturedCreatePayloads[0].vdom)).toBe(false);
                expect(hasAnyI18nKey(mountData.vnode)).toBe(false);
                if (!mode.useDomApiRenderer) {
                    expect(mountData.outerHTML).toContain('Sample title');
                    expect(mountData.outerHTML).toContain('aria-label="Sample title"');
                    expect(mountData.outerHTML).not.toContain('i18n=');
                    expect(mountData.outerHTML).not.toContain('[object Object]')
                }

                // Live component.vdom preserves declaration for future switches
                expect(Object.hasOwn(child.vdom.cn[0], 'i18n')).toBe(true);

                // Update path (updateVdom / updateBatch)
                root.getLocaleProvider().locale = 'de';
                await child.promiseUpdate();

                expect(capturedBatchPayloads.length).toBeGreaterThan(0);
                for (const batch of capturedBatchPayloads) {
                    expect(hasAnyI18nKey(batch)).toBe(false)
                }

                expect(hasAnyI18nKey(child.vnode)).toBe(false);
                expect(child.vnode.childNodes[0].textContent).toBe('Deutsch Titel');
                expect(child.vnode.childNodes[0].attributes['aria-label']).toBe('Deutsch Titel');
                expect(child.vnode.childNodes[1].textContent).toBe('1 Eintrag');

                // Subsequent unrelated rerender retains active German translation
                child.cls = ['extra-cls'];
                await child.promiseUpdate();
                expect(child.vnode.childNodes[0].textContent).toBe('Deutsch Titel');
                expect(hasAnyI18nKey(child.vnode)).toBe(false)
            } finally {
                VdomHelper.create      = origCreate;
                VdomHelper.updateBatch = origUpdateBatch;
                root.destroy()
            }
        })
    }

    test('AC-4 defensive guard: Helper#createVnode skips raw i18n property even when called directly', () => {
        const vnode = VdomHelper.createVnode({
            tag : 'div',
            id  : `direct-vnode-${runId}`,
            i18n: {text: 'should.not.leak'},
            text: 'Safe text'
        });

        expect(Object.hasOwn(vnode.attributes, 'i18n')).toBe(false);
        expect(vnode.textContent).toBe('Safe text')
    });

    test('AC-5: declaring an i18n target beneath static: true emits structured dev diagnostic while keeping static zero-diff invariant', async () => {
        const diagnostics = [],
              warnings    = [],
              origWarn    = console.warn;

        console.warn = (...args) => warnings.push(args);

        const root = Neo.create(Container, {
            appName,
            id            : `loc-static-root-${runId}`,
            localeProvider: {
                catalogs: {
                    de: {'test.static.label': 'Statisch DE'}
                },
                diagnosticHandler: d => diagnostics.push(d),
                locale           : 'en'
            },
            items: [{
                module: Component,
                id    : `loc-static-child-${runId}`,
                vdom  : {
                    tag: 'div',
                    cn : [{
                        tag   : 'div',
                        id    : `static-shell-${runId}`,
                        static: true,
                        cn    : [{
                            tag : 'span',
                            id  : `static-leaf-${runId}`,
                            i18n: {
                                text    : 'test.static.label',
                                defaults: {'test.static.label': 'Static EN'}
                            }
                        }]
                    }]
                }
            }]
        });

        const child = root.items[0];

        try {
            await root.initVnode();
            root.mounted = true;

            const staticDiag = diagnostics.find(d => d.code === 'I18N_STATIC_ANCESTOR');
            expect(staticDiag).toBeTruthy();
            expect(staticDiag.key).toBe('test.static.label');
            expect(staticDiag.nodeId).toBe(`static-leaf-${runId}`);
            expect(warnings.some(w => w[1]?.code === 'I18N_STATIC_ANCESTOR')).toBe(true);

            // Static zero-diff invariant remains intact
            const staticVnode = child.vnode.childNodes[0];
            expect(staticVnode.static).toBe(true);
            const deltas = VdomHelper.createDeltas({oldVnode: staticVnode, vnode: staticVnode});
            expect(deltas.default).toEqual([]);
            expect(deltas.remove).toEqual([])
        } finally {
            console.warn = origWarn;
            root.destroy()
        }
    });

    test('moving a localized or VDOM-i18n component across locale owners fires onLocaleChange(reason: owner) and re-resolves', async () => {
        const calls = [];

        class OwnerTrackedControl extends Component {
            static config = {
                className: 'Test.Localization.OwnerTrackedControl',
                localized: true
            }

            onLocaleChange(payload) {
                calls.push({locale: payload.locale, reason: payload.reason});
                this.text = this.t('test.control.title', {default: 'Sample title'})
            }
        }
        OwnerTrackedControl = Neo.setupClass(OwnerTrackedControl);

        const hostEn = Neo.create(Container, {
                  appName,
                  id            : `loc-move-en-${runId}`,
                  localeProvider: {
                      catalogs: {en: {'test.control.title': 'English Title'}},
                      locale  : 'en'
                  },
                  items: [{
                      module: OwnerTrackedControl,
                      id    : `loc-move-ctrl-${runId}`
                  }, {
                      module: LocalizedSampleControl,
                      id    : `loc-move-vdom-${runId}`
                  }]
              }),
              hostDe = Neo.create(Container, {
                  appName,
                  id            : `loc-move-de-${runId}`,
                  localeProvider: {
                      catalogs: {de: {'test.control.title': 'Deutsch Titel'}},
                      locale  : 'de'
                  },
                  items: []
              });

        const ctrl     = hostEn.items[0],
              vdomCtrl = hostEn.items[1];

        try {
            await hostEn.initVnode();
            await hostDe.initVnode();
            hostEn.mounted = true;
            hostDe.mounted = true;

            expect(calls).toEqual([]);
            expect(vdomCtrl.vnode.childNodes[0].textContent).toBe('English Title');

            hostDe.add(ctrl);
            hostDe.add(vdomCtrl);
            await vdomCtrl.promiseUpdate();

            expect(calls.at(-1)).toEqual({locale: 'de', reason: 'owner'});
            expect(ctrl.text).toBe('Deutsch Titel');
            expect(hostEn.getLocaleProvider().getComponentCount()).toBe(0);
            expect(hostDe.getLocaleProvider().getComponentCount()).toBe(2);
            expect(vdomCtrl.vnode.childNodes[0].textContent).toBe('Deutsch Titel')
        } finally {
            hostEn.destroy();
            hostDe.destroy()
        }
    })
});
