import {setup} from '../../setup.mjs';

const appName = 'OverlayLocaleAttributesTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Button         from '../../../../src/button/Base.mjs';
import ComboBox       from '../../../../src/form/field/ComboBox.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import Dialog         from '../../../../src/dialog/Base.mjs';
import LocaleProvider from '../../../../src/localization/Provider.mjs';
import MenuList       from '../../../../src/menu/List.mjs';
import Toast          from '../../../../src/component/Toast.mjs';
import ToastManager   from '../../../../src/manager/Toast.mjs';
import Tooltip        from '../../../../src/tooltip/Base.mjs';

import '../../../../src/manager/Instance.mjs';

test.describe('ADR 0046 §2.6 — detached overlays carry their locale owner lang and dir', () => {
    let created = [],
        origAlign, origSetStyle;

    const track = instance => {
        created.push(instance);
        return instance
    };

    const create = (module, config) => track(Neo.create(module, config));

    test.beforeEach(() => {
        Neo.ns('Neo.main.DomAccess', true);
        origAlign    = Neo.main.DomAccess.align;
        origSetStyle = Neo.main.DomAccess.setStyle;

        Neo.main.DomAccess.align    = async () => {};
        Neo.main.DomAccess.setStyle = () => {}
    });

    test.afterEach(() => {
        created.reverse().forEach(instance => {
            if (instance.isDestroyed) {
                return
            }

            if (instance instanceof Toast) {
                ToastManager.removeToast(instance.id);
                ToastManager.unregister(instance);
                Component.prototype.destroy.call(instance);
                return
            }

            instance.destroy()
        });
        created = [];

        Neo.main.DomAccess.align    = origAlign;
        Neo.main.DomAccess.setStyle = origSetStyle
    });

    test('floating button menu and picker carry owner lang/dir, follow live switches, and keep provider componentCount pure', async () => {
        const root = create(Container, {
            appName,
            id            : 'overlay-menu-picker-root',
            localeProvider: {
                dir   : 'rtl',
                locale: 'de'
            },
            items: [{
                module: Button,
                id    : 'overlay-menu-btn',
                text  : 'Menu',
                menu  : {
                    items: [{text: 'Option A'}, {text: 'Option B'}]
                }
            }, {
                module: ComboBox,
                id    : 'overlay-picker-field',
                store : {
                    data: [{id: 1, name: 'One'}, {id: 2, name: 'Two'}]
                }
            }]
        });

        await root.initVnode();
        root.mounted = true;

        const provider = root.getLocaleProvider(),
              button   = root.items[0],
              combo    = root.items[1];

        await button.menuListReady;

        const menu   = button.menuList,
              picker = combo.getPicker();

        expect(root.vdom.lang).toBe('de');
        expect(root.vdom.dir).toBe('rtl');

        // Button menu and picker render under document.body and carry owner lang & dir
        expect(menu.parentId).toBe('document.body');
        expect(menu.lang).toBe('de');
        expect(menu.dir).toBe('rtl');
        expect(menu.vdom.lang).toBe('de');
        expect(menu.vdom.dir).toBe('rtl');

        expect(picker.parentId).toBe('document.body');
        expect(picker.lang).toBe('de');
        expect(picker.dir).toBe('rtl');
        expect(picker.vdom.lang).toBe('de');
        expect(picker.vdom.dir).toBe('rtl');

        // Non-detached children inside root stay untouched (inherit via DOM)
        expect(button.lang).toBeNull();
        expect(button.dir).toBeNull();
        expect(provider.getComponentCount()).toBe(0);

        await menu.initVnode();
        menu.mounted = true;
        await picker.initVnode();
        picker.mounted = true;

        // Live switch to {locale: 'en', dir: null} while overlays are shown
        provider.set({dir: null, locale: 'en'});

        expect(root.lang).toBe('en');
        expect(root.dir).toBeNull();
        expect(menu.lang).toBe('en');
        expect(menu.dir).toBeNull();
        expect(menu.vdom.lang).toBe('en');
        expect(Object.hasOwn(menu.vdom, 'dir')).toBe(false);

        expect(picker.lang).toBe('en');
        expect(picker.dir).toBeNull();
        expect(picker.vdom.lang).toBe('en');
        expect(Object.hasOwn(picker.vdom, 'dir')).toBe(false);

        // Live switch to dir: 'auto' with Arabic derives rtl onto root and both shown overlays
        provider.set({dir: 'auto', locale: 'ar'});
        expect(menu.lang).toBe('ar');
        expect(menu.dir).toBe('rtl');
        expect(picker.lang).toBe('ar');
        expect(picker.dir).toBe('rtl')
    });

    test('dialog and toast with a locale owner carry and update lang/dir; standalone overlays without an owner write nothing', async () => {
        const root = create(Container, {
            appName,
            id            : 'overlay-dialog-toast-root',
            localeProvider: {
                dir   : 'rtl',
                locale: 'de'
            }
        });

        const ownedDialog = create(Dialog, {
            appName,
            autoInitVnode  : false,
            autoMount      : false,
            autoShow       : false,
            id             : 'overlay-owned-dialog',
            parentComponent: root,
            title          : 'Owned'
        });

        const ownedToast = create(Toast, {
            appName,
            id             : 'overlay-owned-toast',
            msg            : 'Saved',
            parentComponent: root
        });

        const unownedDialog = create(Dialog, {
            appName,
            autoInitVnode: false,
            autoMount    : false,
            autoShow     : false,
            id           : 'overlay-unowned-dialog',
            title        : 'Standalone'
        });

        const unownedToast = create(Toast, {
            appName,
            id : 'overlay-unowned-toast',
            msg: 'Standalone'
        });

        expect(ownedDialog.lang).toBe('de');
        expect(ownedDialog.dir).toBe('rtl');
        expect(ownedToast.lang).toBe('de');
        expect(ownedToast.dir).toBe('rtl');

        expect(unownedDialog.lang).toBeNull();
        expect(unownedDialog.dir).toBeNull();
        expect(Object.hasOwn(unownedDialog.vdom, 'lang')).toBe(false);
        expect(Object.hasOwn(unownedDialog.vdom, 'dir')).toBe(false);

        expect(unownedToast.lang).toBeNull();
        expect(unownedToast.dir).toBeNull();
        expect(Object.hasOwn(unownedToast.vdom, 'lang')).toBe(false);
        expect(Object.hasOwn(unownedToast.vdom, 'dir')).toBe(false);

        root.getLocaleProvider().set({dir: null, locale: 'fr'});

        expect(ownedDialog.lang).toBe('fr');
        expect(ownedDialog.dir).toBeNull();
        expect(ownedToast.lang).toBe('fr');
        expect(ownedToast.dir).toBeNull();

        expect(unownedDialog.lang).toBeNull();
        expect(unownedToast.lang).toBeNull()
    });

    test('explicit lang or dir configured on an overlay wins over derived values across switches', async () => {
        const root = create(Container, {
            appName,
            id            : 'overlay-override-root',
            localeProvider: {
                dir   : 'rtl',
                locale: 'de'
            },
            items: [{
                module: Button,
                id    : 'overlay-override-btn',
                text  : 'Explicit menu',
                menu  : {
                    dir  : 'ltr',
                    lang : 'es',
                    items: [{text: 'Uno'}]
                }
            }, {
                module: Button,
                id    : 'overlay-partial-override-btn',
                text  : 'Partial menu',
                menu  : {
                    dir  : 'rtl', // matches owner initial dir explicitly — must still survive owner dir -> null
                    items: [{text: 'Eins'}]
                }
            }]
        });

        await root.initVnode();
        root.mounted = true;
        await Promise.all([root.items[0].menuListReady, root.items[1].menuListReady]);

        const provider     = root.getLocaleProvider(),
              explicitMenu = root.items[0].menuList,
              partialMenu  = root.items[1].menuList;

        expect(explicitMenu.lang).toBe('es');
        expect(explicitMenu.dir).toBe('ltr');
        expect(partialMenu.lang).toBe('de');
        expect(partialMenu.dir).toBe('rtl');

        provider.set({dir: null, locale: 'en'});

        // Explicit lang and dir both win
        expect(explicitMenu.lang).toBe('es');
        expect(explicitMenu.dir).toBe('ltr');

        // Partial menu: derived lang switches to 'en', while explicit dir 'rtl' wins even though it matched initial owner dir
        expect(partialMenu.lang).toBe('en');
        expect(partialMenu.dir).toBe('rtl')
    });

    test('shared tooltip switches lang/dir across two locale owners, drops them on an unowned target, honors explicit tooltip lang/dir, and follows live provider dir switches', async () => {
        const windowId  = 'win-overlay-tooltip-attrs',
              providerA = create(LocaleProvider, {dir: 'rtl', locale: 'de'}),
              providerB = create(LocaleProvider, {dir: 'ltr', locale: 'fr'}),
              rootA     = create(Container, {
                  appName,
                  id            : 'tip-attr-root-a',
                  localeProvider: providerA,
                  windowId,
                  items         : [{
                      module : Button,
                      id     : 'tip-attr-btn-a',
                      text   : 'A',
                      tooltip: 'Deutsch Tooltip'
                  }, {
                      module : Button,
                      id     : 'tip-attr-btn-explicit',
                      text   : 'Explicit',
                      tooltip: {dir: 'ltr', lang: 'ja', text: '日本語'}
                  }]
              }),
              rootB     = create(Container, {
                  appName,
                  id            : 'tip-attr-root-b',
                  localeProvider: providerB,
                  windowId,
                  items         : [{
                      module : Button,
                      id     : 'tip-attr-btn-b',
                      text   : 'B',
                      tooltip: 'Info FR'
                  }]
              }),
              unowned   = create(Button, {
                  appName,
                  id     : 'tip-attr-btn-unowned',
                  text   : 'Unowned',
                  tooltip: 'Plain',
                  windowId
              });

        const singleton = track(Tooltip.createSingleton({mainView: rootA, name: appName}, windowId));

        await rootA.initVnode();
        await rootB.initVnode();
        await unowned.initVnode();
        rootA.mounted   = true;
        rootB.mounted   = true;
        unowned.mounted = true;

        const btnA        = rootA.items[0],
              btnExplicit = rootA.items[1],
              btnB        = rootB.items[0];

        // Hover Target A (de, rtl)
        singleton.activeTargetId = btnA.id;
        singleton.activeTarget   = btnA;
        singleton.align          = {target: btnA.id};
        Tooltip.applySingletonTargetConfig(singleton, {target: btnA});
        await singleton.initVnode();
        singleton.mounted = true;
        singleton._hidden = false;

        expect(singleton.lang).toBe('de');
        expect(singleton.dir).toBe('rtl');
        expect(singleton.vdom.lang).toBe('de');
        expect(singleton.vdom.dir).toBe('rtl');
        expect(providerA.getComponentCount()).toBe(0);

        // Live switch on providerA while shown (even without button.tooltip changing!)
        providerA.set({dir: null, locale: 'en'});
        expect(singleton.lang).toBe('en');
        expect(singleton.dir).toBeNull();
        expect(Object.hasOwn(singleton.vdom, 'dir')).toBe(false);

        // Switch back to de/rtl then move to Target B (fr, ltr)
        providerA.set({dir: 'rtl', locale: 'de'});
        expect(singleton.lang).toBe('de');
        expect(singleton.dir).toBe('rtl');

        singleton.activeTargetId = btnB.id;
        singleton.activeTarget   = btnB;
        singleton.align          = {target: btnB.id};
        Tooltip.applySingletonTargetConfig(singleton, {target: btnB});

        expect(singleton.lang).toBe('fr');
        expect(singleton.dir).toBe('ltr');
        expect(providerA.getComponentCount()).toBe(0);
        expect(providerB.getComponentCount()).toBe(0);

        // Move to Target with explicit lang/dir -> explicit values win
        singleton.activeTargetId = btnExplicit.id;
        singleton.activeTarget   = btnExplicit;
        singleton.align          = {target: btnExplicit.id};
        Tooltip.applySingletonTargetConfig(singleton, {target: btnExplicit});

        expect(singleton.lang).toBe('ja');
        expect(singleton.dir).toBe('ltr');

        // Move to unowned Target -> derived and previous explicit lang/dir are both cleared
        singleton.activeTargetId = unowned.id;
        singleton.activeTarget   = unowned;
        singleton.align          = {target: unowned.id};
        Tooltip.applySingletonTargetConfig(singleton, {target: unowned});

        expect(singleton.lang).toBeNull();
        expect(singleton.dir).toBeNull();
        expect(Object.hasOwn(singleton.vdom, 'lang')).toBe(false);
        expect(Object.hasOwn(singleton.vdom, 'dir')).toBe(false);

        // Retarget to Target A then retire -> clears provider-applied attributes cleanly
        singleton.activeTargetId = btnA.id;
        singleton.activeTarget   = btnA;
        Tooltip.applySingletonTargetConfig(singleton, {target: btnA});
        expect(singleton.lang).toBe('de');
        expect(singleton.dir).toBe('rtl');

        singleton.retire();
        expect(singleton.lang).toBeNull();
        expect(singleton.dir).toBeNull()
    });

    test('ownInstance tooltip, raw data-neo-tooltip DOM target, and ancestor provider swap cascade to owned overlays', async () => {
        const windowId = 'win-overlay-cascade',
              root     = create(Container, {
                  appName,
                  id            : 'overlay-cascade-root',
                  localeProvider: {dir: 'rtl', locale: 'de'},
                  windowId,
                  items         : [{
                      module : Button,
                      id     : 'overlay-own-tip-btn',
                      text   : 'Own Tip',
                      tooltip: {ownInstance: true, text: 'Eigener Tipp'}
                  }, {
                      module: Button,
                      id    : 'overlay-cascade-menu-btn',
                      text  : 'Menu',
                      menu  : {items: [{text: 'Item'}]}
                  }]
              });

        await root.initVnode();
        root.mounted = true;

        const ownBtn  = root.items[0],
              ownTip  = ownBtn.tooltip,
              menuBtn = root.items[1];

        await menuBtn.menuListReady;

        const menuList = menuBtn.menuList;

        expect(ownTip.lang).toBe('de');
        expect(ownTip.dir).toBe('rtl');
        expect(menuList.lang).toBe('de');
        expect(menuList.dir).toBe('rtl');

        // Raw [data-neo-tooltip] target inside root resolves via activeTargetPath
        const singleton = track(Tooltip.createSingleton({mainView: root, name: appName}, windowId));
        const rawData   = {
            currentTarget: 'raw-span-id',
            path         : [
                {data: {neoTooltip: 'Raw hint'}, id: 'raw-span-id'},
                {id: ownBtn.id},
                {id: root.id}
            ]
        };

        singleton.activeTargetId   = 'raw-span-id';
        singleton.activeTarget     = null;
        singleton.activeTargetPath = rawData.path;
        Tooltip.applySingletonTargetConfig(singleton, {data: rawData, target: null});

        expect(singleton.lang).toBe('de');
        expect(singleton.dir).toBe('rtl');

        // Swapping root.localeProvider cascades through root and owned children (menuList)
        root.localeProvider = {dir: 'ltr', locale: 'fr'};
        expect(root.lang).toBe('fr');
        expect(root.dir).toBe('ltr');
        expect(menuList.lang).toBe('fr');
        expect(menuList.dir).toBe('ltr');
        expect(ownTip.getLocaleProvider().getLocale()).toBe('fr');

        // Removing root.localeProvider clears derived attributes on root and owned overlays
        root.localeProvider = null;
        expect(root.lang).toBeNull();
        expect(root.dir).toBeNull();
        expect(menuList.lang).toBeNull();
        expect(menuList.dir).toBeNull()
    });

    test('Provider subclasses override detached overlay and shared tooltip attribute dispatch through instance methods', async () => {
        const synced  = [],
              cleared = [];

        class CustomLocaleProvider extends LocaleProvider {
            static config = {
                className: 'Test.localization.CustomOverlayProvider'
            }

            clearTargetLocaleAttributes(component, options) {
                cleared.push(component.id);
                super.clearTargetLocaleAttributes(component, options)
            }

            syncTargetLocaleAttributes(component, options) {
                synced.push(component.id);
                super.syncTargetLocaleAttributes(component, options)
            }
        }

        const CustomProvider = Neo.setupClass(CustomLocaleProvider),
              windowId       = 'win-overlay-subclass',
              provider       = create(CustomProvider, {dir: 'rtl', locale: 'de', windowId}),
              root           = create(Container, {
                  appName,
                  id            : 'overlay-subclass-root',
                  localeProvider: provider,
                  windowId,
                  items         : [{
                      module : Button,
                      id     : 'overlay-subclass-btn',
                      text   : 'Action',
                      menu   : {items: [{text: 'Entry'}]},
                      tooltip: {text: 'Hint'}
                  }]
              });

        await root.initVnode();
        root.mounted = true;

        const btn = root.items[0];
        await btn.menuListReady;

        const menuList  = btn.menuList,
              singleton = track(Tooltip.createSingleton({mainView: root, name: appName}, windowId));

        expect(synced).toContain(root.id);
        expect(synced).toContain(menuList.id);
        expect(menuList.lang).toBe('de');
        expect(menuList.dir).toBe('rtl');

        singleton.activeTarget   = btn;
        singleton.activeTargetId = btn.id;
        Tooltip.applySingletonTargetConfig(singleton, {data: {}, target: btn});

        expect(synced).toContain(singleton.id);
        expect(singleton.lang).toBe('de');
        expect(singleton.dir).toBe('rtl');

        singleton.retire();
        expect(cleared).toContain(singleton.id);
        expect(singleton.lang).toBeNull();
        expect(singleton.dir).toBeNull();

        root.localeProvider = null;
        expect(cleared).toContain(menuList.id);
        expect(menuList.lang).toBeNull();
        expect(menuList.dir).toBeNull()
    })
});
