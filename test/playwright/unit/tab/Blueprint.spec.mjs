import {setup} from '../../setup.mjs';

const appName = 'TabBlueprintTest';

setup({appConfig: {name: appName}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import BodyContainer  from '../../../../src/tab/BodyContainer.mjs';
import Container      from '../../../../src/container/Base.mjs';
import Effect         from '../../../../src/core/Effect.mjs';
import EffectButton   from '../../../../src/tab/header/EffectButton.mjs';
import HeaderButton   from '../../../../src/tab/header/Button.mjs';
import TabContainer   from '../../../../src/tab/Container.mjs';
import '../../../../src/manager/Instance.mjs';

const DefaultTabs = Neo.setupClass(class extends TabContainer {
    static config = {
        className: 'Test.Unit.Tab.Blueprint.DefaultTabs',
        items    : [{header: {text: 'Home'}, html: 'Content'}]
    }
});

const DefaultOuter = Neo.setupClass(class extends Container {
    static config = {
        className: 'Test.Unit.Tab.Blueprint.DefaultOuter',
        items    : [{module: TabContainer, items: [{header: {text: 'Home', iconCls: 'fa fa-home'}, html: 'Content'}]}]
    }
});

const NormalizedTabs = Neo.setupClass(class extends TabContainer {
    static config = {
        className: 'Test.Unit.Tab.Blueprint.NormalizedTabs',
        items    : [{
            header: {
                text        : 'Home',
                iconCls     : 'fa fa-home',
                ariaCurrent : true,
                repeat      : true,
                align       : 't-b',
                vdom        : {tabIndex: 0},
                handler     : () => {},
                domListeners: {keydown: () => {}}
            },
            html: 'Content'
        }]
    }
});

const CaptionButton = Neo.setupClass(class extends HeaderButton {
    static config = {className: 'Test.Unit.Tab.Blueprint.CaptionButton', caption_: null};

    beforeSetCaption(value) {
        return value?.toUpperCase()
    }

    getBlueprintBaseline(config) {
        let baseline = super.getBlueprintBaseline(config);

        return {...baseline, caption: baseline.caption?.toUpperCase()}
    }
});

const CaptionTabs = Neo.setupClass(class extends TabContainer {
    static config = {
        className: 'Test.Unit.Tab.Blueprint.CaptionTabs',
        items    : [{header: {module: CaptionButton, caption: 'home', handler: () => {}}}]
    }
});

const ClassTabs = Neo.setupClass(class extends TabContainer {
    static config = {
        className: 'Test.Unit.Tab.Blueprint.ClassTabs',
        items    : [{header: {cls: 'brand', handler: () => {}}}]
    }
});

const SelectableTabs = Neo.setupClass(class extends TabContainer {
    static config = {
        className: 'Test.Unit.Tab.Blueprint.SelectableTabs',
        items    : [{header: {vdom: {tabIndex: 0}}, html: 'first'}, {html: 'second'}]
    }
});

const NormalizedNoHandlerTabs = Neo.setupClass(class extends TabContainer {
    static config = {
        className: 'Test.Unit.Tab.Blueprint.NormalizedNoHandlerTabs',
        items    : [{header: {text: 'Home', iconCls: 'fa fa-home'}, html: 'Content'}]
    }
});

test.describe('Neo.tab.Container blueprints', () => {
    let instances = [];

    const own = instance => {
        instances.push(instance);
        return instance
    };

    const build = config => own(Neo.create({appName, module: TabContainer, ...config}));

    test.afterEach(() => {
        instances.reverse().forEach(instance => !instance.isDestroyed && instance.destroy());
        instances = []
    });

    test('a live blueprint keeps reordered, added, closed and renamed tabs and the header actions', async () => {
        const original = build({
            items: [
                {header: {text: 'One'}, html: 'first'},
                {header: {text: 'Two', closable: true}, html: 'second'},
                {header: {text: 'Three'}, html: 'third'}
            ]
        });

        original.add({header: {text: 'Four', closable: true}, html: 'fourth'});
        expect(original.closeTab(1)).toBeTruthy();
        original.moveTo(2, 0);
        original.getTabAtIndex(0).text = 'Renamed';
        original.activeIndex = 2;
        original.tabBarPosition = 'left';
        original.headerActions = [{action: 'refresh', text: 'Refresh', showOnFocus: false}];

        await expect.poll(() => original.getTabAtIndex(2).pressed).toBe(true);

        const data = original.toConfig(),
              copy = build(JSON.parse(JSON.stringify(data)));

        expect(data.items).toEqual([
            {header: {text: 'Renamed', closable: true}, html: 'fourth'},
            {header: {text: 'One'}, html: 'first'},
            {header: {text: 'Three'}, html: 'third'}
        ]);
        expect(data.activeIndex).toBe(2);
        expect(data.tabBarPosition).toBe('left');
        expect(data.headerActions).toEqual(original.headerActions);
        expect(copy.toConfig()).toEqual(data);
        expect(copy.getCount()).toBe(3);
        expect(copy.getAction('refresh').text).toBe('Refresh');
        expect(copy.getActiveCard().html).toBe('third');
        expect(copy.getTabBar()).not.toBe(original.getTabBar());

        original.getTabAtIndex(0).text = 'Original only';
        expect(copy.getTabAtIndex(0).text).toBe('Renamed');

        copy.getTabButtons().forEach((tab, index) => {
            const card = copy.getCard(index);

            expect(tab.id).not.toBe(original.getTabAtIndex(index).id);
            expect(tab.vdom['aria-controls']).toBe(card.id);
            expect(card.getVdomRoot()['aria-labelledby']).toBe(tab.id)
        });

        copy.add({header: {text: 'Five', closable: true}, html: 'fifth'});
        expect(copy.getCount()).toBe(4);
        copy.activeIndex = 3;
        await expect.poll(() => copy.getTabAtIndex(3).pressed).toBe(true);
        expect(copy.getActiveCard().html).toBe('fifth');
        expect(copy.closeTab(3)).toBeTruthy();
        expect(copy.getCount()).toBe(3)
    });

    test('a header can name its effect button by module, className or ntype', () => {
        const original = build({
            items: [
                {header: {module: EffectButton, text: 'Module'}},
                {header: {className: 'Neo.tab.header.EffectButton', text: 'Class'}},
                {header: {ntype: 'tab-header-effect-button', text: 'Type'}}
            ]
        });

        expect(original.getTabButtons().map(button => button.className)).toEqual(Array(3).fill('Neo.tab.header.EffectButton'));

        const data = original.toConfig(),
              copy = build(JSON.parse(JSON.stringify(data)));

        expect(data.items.map(({header}) => header.className)).toEqual(Array(3).fill('Neo.tab.header.EffectButton'));
        expect(copy.getTabButtons().every(button => button instanceof EffectButton)).toBe(true);
        expect(copy.toConfig()).toEqual(data)
    });

    test('authored container ids, card role and flex survive a round trip', () => {
        const ids    = {bodyContainerId: 'blueprint-body', tabBarId: 'blueprint-bar', tabStripId: 'blueprint-strip'},
            original = build({
                ...ids,
                items: [{header: {text: 'Region'}, role: 'region', flex: 'none'}]
            }),
            data     = original.toConfig();

        expect(data).toMatchObject(ids);
        expect(data.items).toEqual([{header: {text: 'Region'}, role: 'region', flex: 'none'}]);
        original.destroy();

        const copy = build(JSON.parse(JSON.stringify(data)));

        expect(copy.getCardContainer().id).toBe(ids.bodyContainerId);
        expect(copy.getTabBar().id).toBe(ids.tabBarId);
        expect(copy.getTabStrip().id).toBe(ids.tabStripId);
        expect(copy.getCard(0).role).toBe('region');
        expect(copy.getCard(0).flex).toBe('none');
        expect(copy.toConfig()).toEqual(data)
    });

    test('missing header functions refer to their current data paths, including inside another container', () => {
        const outer = own(Neo.create(Container, {
            appName,
            items: [{module: TabContainer, items: [{header: {text: 'One', handler: () => {}}}]}]
        })),
            missing = [];

        expect(outer.toConfig({missing}).items[0].items[0].header).toEqual({text: 'One'});
        expect(missing).toEqual(['items[0].items[0].header.handler']);

        outer.items[0].getTabAtIndex(0).handler = null;
        missing.length = 0;
        outer.toConfig({missing});
        expect(missing).toEqual([])
    });

    test('empty headers stay out of the data after reading the live button', () => {
        const tabs = build({items: [
            {html: 'headerless'},
            {html: 'handler only', header: {handler: () => {}}},
            {html: 'cleared', header: {text: 'Before'}}
        ]}),
            missing = [];

        tabs.getTabAtIndex(2).text = null;

        expect(tabs.toConfig({missing}).items).toEqual([{html: 'headerless'}, {html: 'handler only'}, {html: 'cleared'}]);
        expect(missing).toEqual(['items[1].header.handler'])
    });

    test('switching default tabs leaves the header markup and cards implicit', async () => {
        const tabs = own(Neo.create(SelectableTabs, {appName}));

        tabs.activeIndex = 1;
        await expect.poll(() => tabs.getTabAtIndex(0).vdom['aria-selected']).toBe(false);

        expect(tabs.toConfig()).toEqual({className: SelectableTabs.prototype.className, activeIndex: 1});

        const button = tabs.getTabAtIndex(0);

        button.vdom.tabIndex = -1;
        expect(tabs.toConfig().items[0].header.vdom.tabIndex).toBe(-1);
        button.vdom.tabIndex = 0;
        button.vdom['data-live'] = 'edited';
        expect(tabs.toConfig().items[0].header.vdom['data-live']).toBe('edited')
    });

    test('reading a changed header omits generated markup and keeps a root tag edit', () => {
        const tabs = own(Neo.create(SelectableTabs, {appName})),
            button = tabs.getTabAtIndex(0);

        button.text = 'changed';
        expect.soft(tabs.toConfig().items[0].header.vdom).toEqual({tabIndex: 0});

        button.text = null;
        button.vdom.tag = 'a';
        expect(tabs.toConfig().items?.[0].header.vdom.tag).toBe('a')
    });

    test('both tab buttons omit generated link attributes but keep a live data attribute', () => {
        for (const module of [HeaderButton, EffectButton]) {
            const tabs   = build({items: [{header: {module, text: 'Docs', url: '/docs'}}]}),
                  button = tabs.getTabAtIndex(0);

            expect(tabs.toConfig().items[0].header.vdom).toBeUndefined();
            button.vdom['data-owner'] = 'author';
            expect(tabs.toConfig().items[0].header.vdom).toEqual({'data-owner': 'author'})
        }
    });

    test('a standard tab that edits the current route keeps its generated button markup implicit', () => {
        const tabs = build({items: [{header: {editRoute: true, route: '/settings'}}]});

        expect(tabs.getTabAtIndex(0).vdom.tag).toBe('button');
        expect(tabs.toConfig().items[0].header).toEqual({editRoute: true, route: '/settings'})
    });

    test('an effect tab edits the current route by default without serializing generated button markup', () => {
        const tabs = build({items: [{header: {module: EffectButton, route: '/settings'}}]});

        expect(tabs.getTabAtIndex(0).vdom).toMatchObject({tag: 'button', type: 'button'});
        expect(tabs.toConfig().items[0].header).toEqual({className: EffectButton.prototype.className, route: '/settings'})
    });

    test('both tab buttons round-trip non-editing routes as links without authored markup', () => {
        for (const module of [HeaderButton, EffectButton]) {
            const tabs = build({items: [{header: {module, editRoute: false, route: '/settings'}}]}),
                  root = tabs.getTabAtIndex(0).vdom,
                  data = tabs.toConfig(),
                  copy = build(JSON.parse(JSON.stringify(data)));

            expect(root.tag).toBe('a');
            expect(root.href).toContain('/settings');
            expect(data.items[0].header.vdom).toBeUndefined();
            expect(copy.getTabAtIndex(0).vdom).toMatchObject({tag: 'a', href: root.href});
            expect(copy.toConfig()).toEqual(data)
        }
    });

    test('authored root attributes survive rebuilding a tab with a standard button', () => {
        const tabs   = build({items: [{header: {text: 'Docs', vdom: {tabIndex: 0}}}]}),
              button = tabs.getTabAtIndex(0);

        button.vdom['data-owner'] = 'author';
        button.url = '/docs';

        const data = tabs.toConfig(),
              copy = build(JSON.parse(JSON.stringify(data))),
              root = copy.getTabAtIndex(0).vdom;

        expect(data.items[0].header.vdom).toEqual({tabIndex: 0, 'data-owner': 'author'});
        expect(root).toMatchObject({tag: 'a', tabIndex: 0, 'data-owner': 'author'});
        expect(copy.toConfig()).toEqual(data)
    });

    test('a generated header leaves appended children in the data and a standalone button keeps its own markup', () => {
        for (const module of [HeaderButton, EffectButton]) {
            const tabs       = build({items: [{header: {module, vdom: {tabIndex: 0}}}]}),
                  standalone = own(Neo.create(module, {appName, vdom: {tabIndex: 0}})),
                  child      = {tag: 'small', text: 'Authored'};

            tabs.getTabAtIndex(0).vdom.cn.push({...child});
            standalone.vdom.cn.push({...child});

            expect(tabs.toConfig().items[0].header.vdom.cn).toEqual([child]);
            expect(standalone.toConfig().vdom.cn).toContainEqual(child)
        }
    });

    test('an ordinary string class default stays implicit with its handler', () => {
        const tabs    = own(Neo.create(ClassTabs, {appName})),
              missing = [];

        expect(tabs.toConfig({missing})).toEqual({className: ClassTabs.prototype.className});
        expect(missing).toEqual([]);

        const component = own(Neo.create(Container, {appName, cls: 'brand', wrapperCls: ['shell']}));

        expect(component.matchesConfig({module: Container, cls: 'brand', wrapperCls: 'shell'})).toBe(true);
        component.wrapperCls = ['other'];
        expect(component.matchesConfig({module: Container, cls: 'brand', wrapperCls: 'shell'})).toBe(false)
    });

    test('a custom header owns the read-time mapping for its normalized config', () => {
        const tabs   = own(Neo.create(CaptionTabs, {appName})),
              button = tabs.getTabAtIndex(0);

        expect(button.caption).toBe('HOME');
        expect(tabs.toConfig()).toEqual({className: CaptionTabs.prototype.className});

        button.caption = 'away';
        expect(tabs.toConfig().items[0].header.caption).toBe('AWAY');
        button.caption = 'home';
        expect(tabs.toConfig()).toEqual({className: CaptionTabs.prototype.className})
    });

    test('a change to a default tab header prevents elision of the default cards', () => {
        const tabs = own(Neo.create(DefaultTabs, {appName}));

        expect(tabs.toConfig()).toEqual({className: 'Test.Unit.Tab.Blueprint.DefaultTabs'});
        tabs.getTabAtIndex(0).text = 'Start';

        const data = tabs.toConfig(),
              copy = own(Neo.create(JSON.parse(JSON.stringify(data))));

        expect(data.items).toEqual([{header: {text: 'Start'}, html: 'Content'}]);
        expect(copy.getTabAtIndex(0).text).toBe('Start');
        expect(copy.toConfig()).toEqual(data)
    });

    test('a change to a tab header nested in default items reaches both the data and the missing paths', () => {
        const outer = own(Neo.create(DefaultOuter, {appName})),
            missing = [],
            button  = outer.items[0].getTabAtIndex(0);

        expect(outer.toConfig()).toEqual({className: 'Test.Unit.Tab.Blueprint.DefaultOuter'});
        button.text    = 'Start';
        button.handler = () => {};

        const data = outer.toConfig({missing}),
              copy = own(Neo.create(JSON.parse(JSON.stringify(data))));

        expect(data.items[0].items).toEqual([{header: {text: 'Start', iconCls: ['fa', 'fa-home']}, html: 'Content'}]);
        expect(missing).toEqual(['items[0].items[0].header.handler']);
        expect(copy.items[0].getTabAtIndex(0).text).toBe('Start')
    });

    test('normalizing authored header defaults does not lose their functions before a live change', () => {
        const tabs   = own(Neo.create(NormalizedTabs, {appName})),
            missing  = [],
            original = tabs.getTabAtIndex(0),
            data     = tabs.toConfig({missing}),
            copy     = own(Neo.create(JSON.parse(JSON.stringify(data))));

        expect(data).toEqual({className: 'Test.Unit.Tab.Blueprint.NormalizedTabs'});
        expect(missing).toEqual([]);
        expect(copy.getTabAtIndex(0).handler).toBe(original.handler);

        original.text = 'Start';

        const renamed = tabs.toConfig({missing}),
            rebuilt   = own(Neo.create(JSON.parse(JSON.stringify(renamed))));

        expect(renamed.items[0].header).toMatchObject({text: 'Start', iconCls: ['fa', 'fa-home']});
        expect(missing.sort()).toEqual(['items[0].header.domListeners[0].keydown', 'items[0].header.handler']);
        expect(rebuilt.getTabAtIndex(0).text).toBe('Start')
    });

    test('a change to a normalized header value stays in the blueprint', () => {
        const tabs = own(Neo.create(NormalizedNoHandlerTabs, {appName}));

        tabs.getTabAtIndex(0).iconCls = ['fa', 'fa-user'];

        const data = tabs.toConfig(),
              copy = own(Neo.create(JSON.parse(JSON.stringify(data))));

        expect(data.items[0].header.iconCls).toEqual(['fa', 'fa-user']);
        expect(copy.getTabAtIndex(0).iconCls).toBe('fa fa-user');

        copy.getTabAtIndex(0).iconCls = 'fa fa-home';
        expect(copy.toConfig()).toEqual({className: NormalizedNoHandlerTabs.prototype.className})
    });

    test('adding and removing a header handler changes missing data even with normalized defaults', () => {
        const tabs   = own(Neo.create(NormalizedNoHandlerTabs, {appName})),
            missing  = [],
            original = tabs.getTabAtIndex(0);

        original.handler = () => {};
        expect(tabs.toConfig({missing}).items[0].header.text).toBe('Home');
        expect(missing).toEqual(['items[0].header.handler']);

        original.handler = null;
        missing.length   = 0;
        expect(tabs.toConfig({missing})).toEqual({className: 'Test.Unit.Tab.Blueprint.NormalizedNoHandlerTabs'});
        expect(missing).toEqual([])
    });

    test('a standalone body container does not infer a tab container\'s card defaults', () => {
        const body = own(Neo.create(BodyContainer, {
            appName,
            items: [{role: 'tabpanel', flex: 1, isTab: true, html: 'one'}, {html: 'two'}]
        })),
            data   = body.toConfig(),
            copy   = own(Neo.create(JSON.parse(JSON.stringify(data))));

        expect(data.items).toEqual([{role: 'tabpanel', flex: 1, isTab: true, html: 'one'}, {html: 'two'}]);
        expect(copy.items[0].role).toBe('tabpanel');
        expect(copy.items[0].flex).toBe(1);
        expect(copy.items[0].isTab).toBe(true);
        expect(copy.toConfig()).toEqual(data)
    });

    test('reading tabs as data does not subscribe the surrounding effect', () => {
        const tabs = build({items: [{header: {text: 'One'}}]}),
            effect = own(new Effect({fn: () => tabs.toConfig()}));

        expect(effect.dependencies.size).toBe(0)
    });
});
