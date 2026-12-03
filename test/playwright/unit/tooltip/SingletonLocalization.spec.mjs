import {setup} from '../../setup.mjs';

const appName = 'TooltipSingletonLocalizationTest';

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
import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import LocaleProvider from '../../../../src/localization/Provider.mjs';
import Tooltip        from '../../../../src/tooltip/Base.mjs';

import '../../../../src/manager/Instance.mjs';

test.describe('Neo.tooltip.Base shared singleton localization & live-open sync', () => {
    let created = [],
        origAlign, origSetStyle;

    const create = (module, config) => {
        const instance = Neo.create(module, config);
        created.push(instance);
        return instance
    };

    test.beforeEach(() => {
        Neo.ns('Neo.main.DomAccess', true);
        origAlign    = Neo.main.DomAccess.align;
        origSetStyle = Neo.main.DomAccess.setStyle;

        Neo.main.DomAccess.align    = async () => {};
        Neo.main.DomAccess.setStyle = () => {};

        Neo.appsByName.MultiAppTooltipA = [{fire: Neo.emptyFn, name: 'MultiAppTooltipA', vnodeInitialising: false}];
        Neo.appsByName.MultiAppTooltipB = [{fire: Neo.emptyFn, name: 'MultiAppTooltipB', vnodeInitialising: false}]
    });

    test.afterEach(() => {
        created.reverse().forEach(instance => instance.isDestroyed || instance.destroy());
        created = [];

        Neo.main.DomAccess.align    = origAlign;
        Neo.main.DomAccess.setStyle = origSetStyle;

        delete Neo.appsByName.MultiAppTooltipA;
        delete Neo.appsByName.MultiAppTooltipB
    });

    test('updating component.tooltip refreshes an already-open shared singleton in place without re-hover', async () => {
        const windowId = 'win-tooltip-live-sync',
              root     = create(Container, {
                  appName,
                  id            : 'live-sync-root',
                  localeProvider: {
                      catalogs: {
                          de: {'test.tip': 'Groß-/Kleinschreibung beachten'}
                      },
                      locale: 'en'
                  },
                  windowId,
                  items: [{
                      module : Button,
                      id     : 'live-sync-btn',
                      text   : 'Aa',
                      tooltip: 'Match case'
                  }, {
                      module : Button,
                      id     : 'live-sync-other',
                      text   : 'Other',
                      tooltip: 'Other tip'
                  }]
              });

        const singleton = Tooltip.createSingleton({mainView: root, name: appName}, windowId);
        created.push(singleton);

        await root.initVnode();
        root.mounted = true;

        const button = root.items[0],
              other  = root.items[1];

        // Open the shared tooltip on `button`
        singleton.activeTargetId = button.id;
        singleton.activeTarget   = button;
        singleton.align          = {target: button.id};
        Tooltip.applySingletonTargetConfig(singleton, {target: button});
        await singleton.initVnode();
        singleton.mounted = true;
        singleton._hidden = false;
        singleton.painted = true;

        const labelBefore = singleton.items[0];
        expect(labelBefore.text).toBe('Match case');
        expect(singleton.getLocaleProvider()).toBe(root.getLocaleProvider());

        // Updating another button's tooltip must not disturb the open tooltip on `button`
        other.tooltip = 'Changed other tip';
        expect(singleton.items[0]).toBe(labelBefore);
        expect(labelBefore.text).toBe('Match case');

        // Updating the active target's tooltip refreshes the painted tooltip in place
        button.tooltip = 'Groß-/Kleinschreibung beachten';
        expect(singleton.items[0]).toBe(labelBefore);
        expect(labelBefore.text).toBe('Groß-/Kleinschreibung beachten');
        expect(singleton.mounted).toBe(true);
        expect(singleton._hidden).toBe(false);

        // Clearing tooltip on the active target hides the shared singleton
        button.tooltip = null;
        expect(singleton._hidden).toBe(true);
        expect(singleton.activeTargetId).toBeNull()
    });

    test('shared singleton follows the hovered target locale owner across two apps in one window and unregisters on retire', async () => {
        const windowId  = 'win-tooltip-multi-app',
              providerA = create(LocaleProvider, {
                  catalogs: {
                      en: {'shared.tip': 'App A English'},
                      es: {'shared.tip': 'App A Español'}
                  },
                  locale: 'en'
              }),
              providerB = create(LocaleProvider, {
                  catalogs: {
                      de: {'shared.tip': 'App B Deutsch'},
                      fr: {'shared.tip': 'App B Français'}
                  },
                  locale: 'de'
              }),
              rootA = create(Container, {
                  appName       : 'MultiAppTooltipA',
                  id            : 'multi-root-a',
                  localeProvider: providerA,
                  windowId,
                  items         : [{
                      module : Button,
                      id     : 'multi-btn-a',
                      text   : 'A',
                      tooltip: {i18n: {text: 'shared.tip'}}
                  }]
              }),
              rootB = create(Container, {
                  appName       : 'MultiAppTooltipB',
                  id            : 'multi-root-b',
                  localeProvider: providerB,
                  windowId,
                  items         : [{
                      module : Button,
                      id     : 'multi-btn-b',
                      text   : 'B',
                      tooltip: {i18n: {text: 'shared.tip'}}
                  }]
              });

        // App A creates the window-scoped shared tooltip singleton first (appName === 'MultiAppTooltipA')
        const singleton = Tooltip.createSingleton({mainView: rootA, name: 'MultiAppTooltipA'}, windowId);
        created.push(singleton);
        Tooltip.createSingleton({mainView: rootB, name: 'MultiAppTooltipB'}, windowId);

        expect(singleton.appName).toBe('MultiAppTooltipA');

        await rootA.initVnode();
        await rootB.initVnode();
        rootA.mounted = true;
        rootB.mounted = true;

        const btnA = rootA.items[0],
              btnB = rootB.items[0];

        // Hover App B's button -> resolves against providerB ('de'), NOT singleton's appName ('MultiAppTooltipA')
        singleton.activeTargetId = btnB.id;
        singleton.activeTarget   = btnB;
        singleton.align          = {target: btnB.id};
        Tooltip.applySingletonTargetConfig(singleton, {target: btnB});
        await singleton.initVnode();
        singleton.mounted = true;
        singleton._hidden = false;

        expect(singleton.getLocaleProvider()).toBe(providerB);
        expect(singleton.items[0].text).toBe('App B Deutsch');
        expect(providerB.getComponentCount()).toBe(1);
        expect(providerA.getComponentCount()).toBe(0);

        // Switching App A's locale leaves App B's open tooltip untouched
        providerA.locale = 'es';
        expect(singleton.items[0].text).toBe('App B Deutsch');

        // Switching App B's locale updates the open shared tooltip immediately in place
        providerB.locale = 'fr';
        expect(singleton.items[0].text).toBe('App B Français');

        // Retargeting to App A's button switches locale owner to providerA ('es') with zero leak on providerB
        singleton.activeTargetId = btnA.id;
        singleton.activeTarget   = btnA;
        singleton.align          = {target: btnA.id};
        Tooltip.applySingletonTargetConfig(singleton, {target: btnA});

        expect(singleton.getLocaleProvider()).toBe(providerA);
        expect(singleton.items[0].text).toBe('App A Español');
        expect(providerB.getComponentCount()).toBe(0);
        expect(providerA.getComponentCount()).toBe(1);

        // Retiring the shared tooltip releases provider membership (zero leaks)
        singleton.retire();
        expect(singleton.localeProvider).toBeNull();
        expect(providerA.getComponentCount()).toBe(0);
        expect(providerB.getComponentCount()).toBe(0)
    });

    test('resolves locale provider via delegated DOM path and ownInstance componentId', () => {
        const provider = create(LocaleProvider, {
                  catalogs: {de: {'own.tip': 'Eigener Tooltip'}},
                  locale  : 'de'
              }),
              host = create(Container, {
                  appName,
                  id            : 'path-locale-host',
                  localeProvider: provider,
                  items         : [{
                      module : Component,
                      id     : 'own-tooltip-owner',
                      tooltip: {ownInstance: true, text: 'Initial'}
                  }]
              });

        const owner   = host.items[0],
              ownTip  = owner.tooltip,
              viaPath = Tooltip.resolveTargetLocaleProvider(null, {
                  path: [
                      {id: 'raw-data-node'},
                      {id: host.id}
                  ]
              });

        expect(viaPath).toBe(provider);
        expect(ownTip.getLocaleProvider()).toBe(provider)
    });
});
