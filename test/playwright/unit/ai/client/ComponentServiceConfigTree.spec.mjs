import {setup} from '../../../setup.mjs';

const appName = 'ComponentServiceConfigTreeTest';

setup({appConfig: {name: appName}});

import {test, expect}   from '@playwright/test';
import Neo              from '../../../../../src/Neo.mjs';
import * as core        from '../../../../../src/core/_export.mjs';
import Button           from '../../../../../src/button/Base.mjs';
import ComponentService from '../../../../../src/ai/client/ComponentService.mjs';
import Container        from '../../../../../src/container/Base.mjs';
import Effect           from '../../../../../src/core/Effect.mjs';
import InstanceService  from '../../../../../src/ai/client/InstanceService.mjs';
import Segmented        from '../../../../../src/button/Segmented.mjs';
import TabContainer     from '../../../../../src/tab/Container.mjs';
import '../../../../../src/manager/Instance.mjs';

const DefaultTabs = Neo.setupClass(class extends TabContainer {
    static config = {
        className: 'Test.Unit.Ai.Client.ComponentServiceConfigTree.DefaultTabs',
        items    : [
            {header: {text: 'Alpha'}, html: 'first'},
            {header: {text: 'Beta'},  html: 'second'}
        ]
    }
});

test.describe('Neo.ai.client.ComponentService.getComponentTree (detail: "config")', () => {
    let componentService, instanceService, instances = [];

    const own = instance => {
        instances.push(instance);
        return instance
    };

    const collectEntries = node => node ? [node, ...(node.items || []).flatMap(collectEntries)] : [];

    test.beforeEach(() => {
        componentService = own(Neo.create(ComponentService));
        instanceService  = own(Neo.create(InstanceService))
    });

    test.afterEach(() => {
        instances.reverse().forEach(instance => !instance.isDestroyed && instance.destroy());
        instances = []
    });

    test('AC-1: tab container with three tabs shows three authored children with tab texts; lean levels stay drawn', () => {
        const tabs = own(Neo.create(TabContainer, {
            appName,
            items: [
                {header: {text: 'Overview'}, html: 'first'},
                {header: {text: 'Metrics'},  html: 'second'},
                {header: {text: 'Alerts'},   html: 'third'}
            ]
        }));

        tabs.getTabAtIndex(0).text = 'Summary';
        tabs.getCard(1).html       = 'updated second';

        const configResult = componentService.getComponentTree({rootId: tabs.id, detail: 'config'}),
              leanResult   = componentService.getComponentTree({rootId: tabs.id, lean: true}),
              fullResult   = componentService.getComponentTree({rootId: tabs.id, lean: false});

        expect(configResult.missing).toBeUndefined();
        expect(configResult.tree.className).toBe('Neo.tab.Container');
        expect(configResult.tree.id).toBe(tabs.id);
        expect(configResult.tree.items).toEqual([
            {id: tabs.getCard(0).id, header: {text: 'Summary'}, html: 'first'},
            {id: tabs.getCard(1).id, header: {text: 'Metrics'}, html: 'updated second'},
            {id: tabs.getCard(2).id, header: {text: 'Alerts'},  html: 'third'}
        ]);

        const expectedDrawn = ['Neo.tab.header.Toolbar', 'Neo.tab.Strip', 'Neo.tab.BodyContainer'];

        expect(leanResult.tree.items.map(item => item.className)).toEqual(expectedDrawn);
        expect(fullResult.tree.items.map(item => item.className)).toEqual(expectedDrawn);
        expect(leanResult.missing).toBeUndefined();
        expect(fullResult.missing).toBeUndefined()
    });

    test('subclass with default static items still lists authored children and ids', () => {
        const tabs   = own(Neo.create(DefaultTabs, {appName})),
              result = componentService.getComponentTree({rootId: tabs.id, detail: 'config'});

        expect(result.tree).toEqual({
            id       : tabs.id,
            className: 'Test.Unit.Ai.Client.ComponentServiceConfigTree.DefaultTabs',
            items    : [
                {id: tabs.getCard(0).id, header: {text: 'Alpha'}, html: 'first'},
                {id: tabs.getCard(1).id, header: {text: 'Beta'},  html: 'second'}
            ]
        })
    });

    test('AC-2: button with runtime-changed text and width shows both and none of the Engine classes', () => {
        const button = own(Neo.create(Button, {
            appName,
            text : 'Initial',
            width: 120
        }));

        button.set({
            text : 'Deploy',
            width: 240
        });

        expect(button.cls.some(name => name.startsWith('neo-'))).toBe(true);

        const {tree, missing} = componentService.getComponentTree({rootId: button.id, detail: 'config'});

        expect(missing).toBeUndefined();
        expect(tree).toEqual({
            id       : button.id,
            className: 'Neo.button.Base',
            text     : 'Deploy',
            width    : 240
        });
        expect(tree.cls).toBeUndefined();

        button.cls = [...button.cls, 'custom-primary'];

        const updated = componentService.getComponentTree({rootId: button.id, detail: 'config'}).tree;

        expect(updated.cls).toEqual(['custom-primary'])
    });

    test('AC-3: every entry carries the live id accepted by get_instance_properties', () => {
        const root = own(Neo.create(Container, {
            appName,
            items: [{
                module: TabContainer,
                items : [
                    {
                        module: Container,
                        header: {text: 'Controls'},
                        items : [{module: Button, text: 'Save', width: 140}]
                    },
                    {header: {text: 'Notes'}, html: 'second'},
                    {header: {text: 'Logs'},  html: 'third'}
                ]
            }]
        }));

        const {tree}  = componentService.getComponentTree({rootId: root.id, detail: 'config'}),
              entries = collectEntries(tree);

        // root + tabs + 3 cards + Save button = 6 authored live entries
        expect(entries).toHaveLength(6);

        for (const entry of entries) {
            expect(typeof entry.id).toBe('string');
            expect(entry.id.length).toBeGreaterThan(0);

            const component = Neo.getComponent(entry.id);

            expect(component).toBeTruthy();

            const {properties} = instanceService.getInstanceProperties({
                id        : entry.id,
                properties: ['id', 'className']
            });

            expect(properties.id).toBe(entry.id);
            expect(properties.className).toBe(component.className)
        }
    });

    test('AC-4: depth cuts the config tree at the exact same level as lean: true and lean: false', () => {
        const root = own(Neo.create(Container, {
            appName,
            items: [{
                module: Container,
                items : [{
                    module: Container,
                    items : [{
                        module : Button,
                        handler: () => {},
                        text   : 'Leaf'
                    }]
                }]
            }]
        }));

        const maxDepthOf = node => {
            const childNodes = (node?.items || []).filter(item => Neo.isObject(item));

            if (!childNodes.length) return 1;
            return 1 + Math.max(...childNodes.map(maxDepthOf))
        };

        for (const depth of [1, 2, 3, 4]) {
            const configResult = componentService.getComponentTree({rootId: root.id, depth, detail: 'config'}),
                  leanResult   = componentService.getComponentTree({rootId: root.id, depth, lean: true}),
                  fullResult   = componentService.getComponentTree({rootId: root.id, depth, lean: false});

            expect(maxDepthOf(configResult.tree)).toBe(depth);
            expect(maxDepthOf(leanResult.tree)).toBe(depth);
            expect(maxDepthOf(fullResult.tree)).toBe(depth);

            if (depth < 4) {
                expect(configResult.missing).toBeUndefined()
            } else {
                expect(configResult.missing).toEqual(['items[0].items[0].items[0].handler'])
            }
        }

        const unbounded = componentService.getComponentTree({rootId: root.id, detail: 'config'});

        expect(maxDepthOf(unbounded.tree)).toBe(4);
        expect(unbounded.missing).toEqual(['items[0].items[0].items[0].handler']);

        // Also verify depth on TabContainer cuts cards cleanly without leaking header missing paths at depth 1
        const tabs = own(Neo.create(TabContainer, {
            appName,
            items: [{
                module: Container,
                header: {text: 'First', handler: () => {}},
                items : [{module: Button, text: 'Inside'}]
            }]
        }));

        const tabDepth1 = componentService.getComponentTree({rootId: tabs.id, depth: 1, detail: 'config'}),
              tabDepth2 = componentService.getComponentTree({rootId: tabs.id, depth: 2, detail: 'config'}),
              tabDepth3 = componentService.getComponentTree({rootId: tabs.id, depth: 3, detail: 'config'});

        expect(tabDepth1.tree.items).toBeUndefined();
        expect(tabDepth1.missing).toBeUndefined();

        expect(tabDepth2.tree.items).toHaveLength(1);
        expect(tabDepth2.tree.items[0].header).toEqual({text: 'First'});
        expect(tabDepth2.tree.items[0].items).toBeUndefined();
        expect(tabDepth2.missing).toEqual(['items[0].header.handler']);

        expect(tabDepth3.tree.items[0].items).toHaveLength(1);
        expect(tabDepth3.tree.items[0].items[0].text).toBe('Inside');
        expect(tabDepth3.missing).toEqual(['items[0].header.handler'])
    });

    test('reports unserializable paths in missing and omits missing when clean', () => {
        const root = own(Neo.create(Container, {
            appName,
            items: [
                {module: Button, text: 'Run', handler: () => {}},
                {module: () => new Promise(() => {}), html: 'Deferred', reference: 'lazy'}
            ]
        }));

        const result = componentService.getComponentTree({rootId: root.id, detail: 'config'});

        expect(result.tree.items).toEqual([
            {id: root.items[0].id, className: 'Neo.button.Base', text: 'Run'},
            {html: 'Deferred', reference: 'lazy'}
        ]);
        expect(result.missing).toEqual(['items[0].handler', 'items[1].module']);

        root.items[0].handler = null;
        root.removeAt(1);

        const clean = componentService.getComponentTree({rootId: root.id, detail: 'config'});

        expect(clean.missing).toBeUndefined();
        expect(clean.tree.items).toEqual([{id: root.items[0].id, className: 'Neo.button.Base', text: 'Run'}])
    });

    test('enforces context.webMcpComponents admission boundary including tab header alignment', () => {
        const tabs = own(Neo.create(TabContainer, {
            appName,
            items: [
                {header: {text: 'One'},   html: 'first'},
                {header: {text: 'Two'},   html: 'second'},
                {header: {text: 'Three'}, html: 'third'}
            ]
        }));

        const card0 = tabs.getCard(0),
              card2 = tabs.getCard(2);

        // Non-admitted root returns null
        expect(componentService.getComponentTree(
            {rootId: tabs.id, detail: 'config'},
            {webMcpComponents: new Set()}
        )).toEqual({tree: null});

        // Root admitted with card0 and card2 (card1 excluded) preserves tab2's header on card2
        const partial = componentService.getComponentTree(
            {rootId: tabs.id, detail: 'config'},
            {webMcpComponents: new Set([tabs, card0, card2])}
        );

        expect(partial.tree.items).toEqual([
            {id: card0.id, header: {text: 'One'},   html: 'first'},
            {id: card2.id, header: {text: 'Three'}, html: 'third'}
        ]);

        // Root admitted with no admitted children omits items
        const rootOnly = componentService.getComponentTree(
            {rootId: tabs.id, detail: 'config'},
            {webMcpComponents: new Set([tabs])}
        );

        expect(rootOnly.tree.items).toBeUndefined()
    });

    test('omits generated internal items on Segmented buttons and does not subscribe effects', () => {
        const segmented = own(Neo.create(Segmented, {
            appName,
            choices: [
                {text: 'Day',  value: 'day'},
                {text: 'Week', value: 'week'}
            ],
            value: 'week'
        }));

        const rootId = segmented.id,
              effect = own(new Effect({
                  fn: () => componentService.getComponentTree({rootId, detail: 'config'})
              }));

        expect(effect.dependencies.size).toBe(0);

        const {tree} = componentService.getComponentTree({rootId, detail: 'config'});

        expect(tree.id).toBe(segmented.id);
        expect(tree.className).toBe('Neo.button.Segmented');
        expect(tree.value).toBe('week');
        expect(tree.items).toBeUndefined()
    });
});
