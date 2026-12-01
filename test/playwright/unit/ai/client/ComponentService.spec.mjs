import {test, expect}   from '@playwright/test';
import Neo              from '../../../../../src/Neo.mjs';
import * as core        from '../../../../../src/core/_export.mjs';
import ComponentService from '../../../../../src/ai/client/ComponentService.mjs';

test.describe('Neo.ai.client.ComponentService.getComputedStyles', () => {
    let original, service, reads, requests;

    test.beforeEach(() => {
        original = {fetch: globalThis.fetch, getComponent: Neo.getComponent, main: Neo.main, windowConfigs: Neo.windowConfigs};
        reads    = [];
        requests = [];
        service  = Neo.create(ComponentService);

        const component = Object.assign(Object.create({className: 'Neo.button.Base'}), {
            additionalThemeFiles: ['Neo.menu.List'],
            className           : 'Test.PublishButton',
            id                  : 'publish',
            windowId            : 'theme-hook-window'
        });
        Neo.getComponent = id => id === component.id ? component : null;
        Neo.windowConfigs = {'theme-hook-window': {environment: 'development'}};
        Neo.main = {DomAccess: {
            getComputedStyle(data) {
                reads.push(data);
                return Object.fromEntries(data.style.map(name => [name, 'computed']))
            }
        }}
    });

    test.afterEach(() => {
        globalThis.fetch = original.fetch;
        Neo.getComponent = original.getComponent;
        Neo.main = original.main;
        Neo.windowConfigs = original.windowConfigs;
        service.destroy()
    });

    test('discovers inherited and additional hooks only for an empty list', async () => {
        globalThis.fetch = async path => {
            requests.push(path);
            return {ok: true, json: async () => ({
                schemaVersion: 1,
                components   : {
                    'button/Base.css': [{name: '--neo-button-color'}],
                    'menu/List.css'  : [{name: '--neo-menu-list-color'}]
                }
            })}
        };

        expect(await service.getComputedStyles({componentId: 'publish', variables: ['display']}))
            .toEqual({styles: {display: 'computed'}});
        expect(requests).toEqual([]);

        expect(await service.getComputedStyles({componentId: 'publish', variables: []})).toEqual({
            styles: {'--neo-button-color': 'computed', '--neo-menu-list-color': 'computed'}
        });
        await service.getComputedStyles({componentId: 'publish', variables: []});
        expect(requests).toEqual(['../../resources/theme-hooks.json']);
        expect(reads[1]).toEqual({
            id      : 'publish',
            style   : ['--neo-button-color', '--neo-menu-list-color'],
            windowId: 'theme-hook-window'
        })
    });

    test('keeps an empty result when the build has no manifest', async () => {
        Neo.windowConfigs['theme-hook-window'].environment = 'dist/production';
        globalThis.fetch = async () => ({ok: false});

        expect(await service.getComputedStyles({componentId: 'publish', variables: []})).toEqual({styles: {}});
        expect(reads).toEqual([])
    })
});

test.describe('Neo.ai.client.ComponentService.serializeComponent', () => {
    let originalGetDirectChildren, service;

    test.beforeEach(() => {
        originalGetDirectChildren = Neo.manager.Component.getDirectChildren;
        service                   = Neo.create(ComponentService)
    });

    test.afterEach(() => {
        Neo.manager.Component.getDirectChildren = originalGetDirectChildren;
        service.destroy()
    });

    test('depth 2 contains direct children once, never the flattened descendant closure', () => {
        const
            root         = {className: 'Root', id: 'root'},
            child        = {className: 'Child', id: 'child'},
            grandchild   = {className: 'Grandchild', id: 'grandchild'},
            childrenById = new Map([
                ['root', [child]],
                ['child', [grandchild]]
            ]);

        Neo.manager.Component.getDirectChildren = id => childrenById.get(id) || [];

        expect(service.serializeComponent({component: root, maxDepth: 2})).toEqual({
            className: 'Root',
            id       : 'root',
            items    : [{className: 'Child', id: 'child'}]
        });
        expect(service.serializeComponent({component: root, maxDepth: 3})).toEqual({
            className: 'Root',
            id       : 'root',
            items    : [{
                className: 'Child',
                id       : 'child',
                items    : [{className: 'Grandchild', id: 'grandchild'}]
            }]
        })
    });
});

test.describe('Neo.ai.client.ComponentService.queryComponent', () => {
    let originalFind, service;

    test.beforeEach(() => {
        originalFind = Neo.manager.Component.find;
        service      = Neo.create(ComponentService)
    });

    test.afterEach(() => {
        Neo.manager.Component.find = originalFind;
        service.destroy()
    });

    test('returnProperties reads dotted paths like its sibling readers, and keeps an unresolvable one as null', () => {
        const component = {className: 'Tree', id: 'tree', store: {count: 3, id: 'tree-store'}};

        Neo.manager.Component.find = () => [component];

        expect(service.queryComponent({selector: {}, returnProperties: ['id', 'store.id', 'store.count', 'store.missing']}))
            .toEqual({components: [{
                className : 'Tree',
                id        : 'tree',
                properties: {id: 'tree', 'store.id': 'tree-store', 'store.count': 3, 'store.missing': null}
            }]})
    });
});

/**
 * @summary Tests for the pure child-surface differ behind verify_component_consistency
 */
test.describe('Neo.ai.client.ComponentService.diffChildSurfaces', () => {
    test('Consistent surfaces produce no mismatches', () => {
        const result = ComponentService.diffChildSurfaces({
            componentId: 'container-1',
            domIds     : ['a', 'b', 'c'],
            itemIds    : ['a', 'b', 'c'],
            vdomIds    : ['a', 'b', 'c']
        });

        expect(result.consistent).toBe(true);
        expect(result.mismatches).toEqual([]);
        expect(result.counts).toEqual({dom: 3, items: 3, vdom: 3})
    });

    test('Duplicate DOM children are detected (the drop-duplication class)', () => {
        const result = ComponentService.diffChildSurfaces({
            componentId: 'container-1',
            domIds     : ['a', 'b', 'a', 'c'],
            itemIds    : ['a', 'b', 'c'],
            vdomIds    : ['a', 'b', 'c']
        });

        expect(result.consistent).toBe(false);
        expect(result.mismatches.some(m => m.type === 'duplicates' && m.surface === 'dom' && m.ids.includes('a'))).toBe(true);
        expect(result.mismatches.some(m => m.type === 'order-or-membership' && m.surfaces.join() === 'vdom,dom')).toBe(true)
    });

    test('Order divergence between items and vdom is reported', () => {
        const result = ComponentService.diffChildSurfaces({
            componentId: 'container-1',
            domIds     : ['a', 'c', 'b'],
            itemIds    : ['a', 'b', 'c'],
            vdomIds    : ['a', 'c', 'b']
        });

        expect(result.consistent).toBe(false);
        expect(result.mismatches).toHaveLength(1);
        expect(result.mismatches[0].surfaces.join()).toBe('items,vdom')
    });

    test('Missing DOM root is its own mismatch and skips DOM comparisons', () => {
        const result = ComponentService.diffChildSurfaces({
            componentId: 'container-1',
            domIds     : null,
            itemIds    : ['a'],
            vdomIds    : ['a']
        });

        expect(result.consistent).toBe(false);
        expect(result.mismatches).toEqual([{type: 'dom-root-missing'}]);
        expect(result.counts.dom).toBe(null)
    });

    test('a vdom node withheld from the DOM is consistent when absent, and listed as withheld (#19282)', () => {
        const result = ComponentService.diffChildSurfaces({
            componentId: 'container-1',
            domIds     : ['a', 'c'],
            itemIds    : ['a', 'b', 'c'],
            vdomIds    : ['a', 'b', 'c'],
            withheldIds: ['b']
        });

        expect(result.consistent).toBe(true);
        expect(result.mismatches).toEqual([]);
        expect(result.withheldIds).toEqual(['b']);
        expect(result.counts).toEqual({dom: 2, items: 3, vdom: 3})
    });

    test('a withheld vdom node that is still rendered is its own mismatch, reported once (#19282)', () => {
        const result = ComponentService.diffChildSurfaces({
            componentId: 'container-1',
            domIds     : ['a', 'b', 'c'],
            itemIds    : ['a', 'b', 'c'],
            vdomIds    : ['a', 'b', 'c'],
            withheldIds: ['b']
        });

        expect(result.consistent).toBe(false);
        expect(result.mismatches).toEqual([{type: 'withheld-node-rendered', ids: ['b']}])
    });
});

test.describe('Neo.ai.client.ComponentService.observeMotion', () => {
    const originalNow = Date.now;

    let originalGetComponent, originalMain, now, service;

    test.beforeEach(() => {
        originalGetComponent = Neo.getComponent;
        originalMain         = Neo.main;
        now                  = 1000;
        Date.now             = () => now;
        service              = Neo.create(ComponentService);
        service.timeout      = async ms => {
            now += ms
        };
    });

    test.afterEach(() => {
        Date.now         = originalNow;
        Neo.getComponent = originalGetComponent;
        Neo.main         = originalMain;
        service.destroy()
    });

    test('samples raw nodeIds through DomAccess with explicit window routing', async () => {
        const calls = [];

        Neo.getComponent = () => null;
        Neo.main = {
            DomAccess: {
                getBoundingClientRect: async data => {
                    calls.push(data);

                    return [
                        {left: 10, top: 20, width: 30, height: 40},
                        {}
                    ]
                }
            }
        };

        const result = await service.observeMotion({
            durationMs: 100,
            intervalMs: 100,
            nodeIds   : ['row-1__cell-0', 'missing-cell'],
            windowId  : 'win-1'
        });

        expect(calls).toEqual([{id: ['row-1__cell-0', 'missing-cell'], windowId: 'win-1'}]);
        expect(result.componentIds).toEqual([]);
        expect(result.nodeIds).toEqual(['row-1__cell-0', 'missing-cell']);
        expect(result.targetIds).toEqual(['row-1__cell-0', 'missing-cell']);
        expect(result.samples).toEqual([{
            t    : 0,
            rects: [
                {left: 10, top: 20, width: 30, height: 40},
                null
            ]
        }])
    });

    test('samples mixed componentIds and nodeIds in component-first order', async () => {
        const calls = [];

        Neo.getComponent = id => id === 'toolbar-1' ? {id, windowId: 'win-c'} : null;
        Neo.main = {
            DomAccess: {
                getBoundingClientRect: async data => {
                    calls.push(data);

                    return [
                        {left: 1, top: 2, width: 3, height: 4},
                        {left: 5, top: 6, width: 7, height: 8}
                    ]
                }
            }
        };

        const result = await service.observeMotion({
            componentIds: ['toolbar-1'],
            durationMs  : 100,
            intervalMs  : 100,
            nodeIds     : ['row-1__cell-0']
        });

        expect(calls).toEqual([{id: ['toolbar-1', 'row-1__cell-0'], windowId: 'win-c'}]);
        expect(result.componentIds).toEqual(['toolbar-1']);
        expect(result.nodeIds).toEqual(['row-1__cell-0']);
        expect(result.targetIds).toEqual(['toolbar-1', 'row-1__cell-0'])
    });

    test('preserves the component-only getDomRect path', async () => {
        const calls = [];

        Neo.getComponent = id => id === 'toolbar-1' ? {
            id,
            windowId  : 'win-c',
            getDomRect: async ids => {
                calls.push(ids);

                return {left: 1, top: 2, width: 3, height: 4}
            }
        } : null;
        Neo.main = {DomAccess: {}};

        const result = await service.observeMotion({
            componentIds: ['toolbar-1'],
            durationMs  : 100,
            intervalMs  : 100
        });

        expect(calls).toEqual([['toolbar-1']]);
        expect(result.nodeIds).toEqual([]);
        expect(result.targetIds).toEqual(['toolbar-1']);
        expect(result.samples[0].rects).toEqual([{left: 1, top: 2, width: 3, height: 4}])
    });

    test('expands cellsOf into raw node targets', async () => {
        Neo.getComponent = () => null;
        Neo.main = {
            DomAccess: {
                getBoundingClientRect: async () => [
                    {left: 1, top: 2, width: 3, height: 4},
                    {left: 5, top: 6, width: 7, height: 8}
                ],
                getChildNodeIds: async ({id, windowId}) => {
                    expect(id).toBe('row-1');
                    expect(windowId).toBe('win-1');

                    return ['row-1__cell-0', 'row-1__cell-1']
                }
            }
        };

        const result = await service.observeMotion({
            cellsOf   : {rowId: 'row-1'},
            durationMs: 100,
            intervalMs: 100,
            windowId  : 'win-1'
        });

        expect(result.nodeIds).toEqual(['row-1__cell-0', 'row-1__cell-1']);
        expect(result.targetIds).toEqual(['row-1__cell-0', 'row-1__cell-1'])
    });

    test('requires at least one target source', async () => {
        await expect(service.observeMotion({durationMs: 100, intervalMs: 100})).rejects.toThrow(
            'componentIds, nodeIds, or cellsOf must provide at least one target'
        )
    });
});
