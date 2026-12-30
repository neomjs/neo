import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'PluginResizableTest'
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Component       from '../../../../src/component/Base.mjs';
import DomEventManager from '../../../../src/manager/DomEvent.mjs';
import DragZone        from '../../../../src/draggable/DragZone.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import Resizable       from '../../../../src/plugin/Resizable.mjs';
import VdomHelper      from '../../../../src/vdom/Helper.mjs';

/**
 * @summary Neo.plugin.Resizable finds the rect its resize stays inside on drag:start.
 *
 * The arms run `onDragStart` on a stub plugin that already holds its drag zone, so no main-thread setup runs.
 */

/**
 * @param {Object[]} path The drag:start path, innermost first
 * @returns {Promise<{measured: Array, plugin: Object}>}
 */
async function dragStart(path) {
    const measured = [],
          plugin   = {
              addBodyCursorCls     : Neo.emptyFn,
              boundaryContainerId  : 'workspace-1',
              boundaryContainerRect: null,
              delegationCls        : 'neo-dialog',
              dragZone             : {dragStart: Neo.emptyFn},
              owner                : {
                  boundaryContainerId: 'workspace-1',
                  getDomRect         : async id => {measured.push(id); return {bottom: 740, height: 740, left: 0, top: 0, width: 1280}},
                  wrapperStyle       : {}
              },
              styleConfig          : 'wrapperStyle'
          };

    Resizable.prototype.onDragStart.call(plugin, {path});

    await new Promise(resolve => setTimeout(resolve, 0));

    return {measured, plugin}
}

test.describe('Neo.plugin.Resizable boundary container', () => {
    test('a container that is no ancestor of the dragged element is measured by its id', async () => {
        // A dialog renders on the body: the workspace that bounds it is not on its path
        const {measured, plugin} = await dragStart([
            {cls: ['neo-dialog'], id: 'dialog-1', rect: {}, tagName: 'div'},
            {cls: [],             id: 'body',     rect: {}, tagName: 'body'}
        ]);

        expect(measured).toEqual(['workspace-1']);
        expect(plugin.boundaryContainerRect.bottom).toBe(740)
    });

    test('an ancestor container is read from the path, with no measuring', async () => {
        const rect               = {bottom: 500, height: 500, left: 0, top: 0, width: 800},
              {measured, plugin} = await dragStart([
                  {cls: ['neo-dialog'], id: 'dialog-1',    rect: {}, tagName: 'div'},
                  {cls: [],             id: 'workspace-1', rect,     tagName: 'div'}
              ]);

        expect(measured).toEqual([]);
        expect(plugin.boundaryContainerRect).toBe(rect)
    })
});

/**
 * A stub plugin past drag:start, resizing into `style` as a dialog does
 * @param {Number|undefined} opacity The owner's opacity before the gesture
 * @param {Function} [getDomRect] Measures the resize boundary, optionally held by the test
 * @returns {Object}
 */
function startedGesture(opacity, getDomRect=async () => ({})) {
    const plugin = {
        addBodyCursorCls   : Neo.emptyFn,
        closeGesture       : Resizable.prototype.closeGesture,
        delegationCls      : 'neo-dialog',
        dragZone           : {dragEnd: Neo.emptyFn, dragProxy: {style: {height: '300px', width: '750px'}}, dragStart: Neo.emptyFn},
        owner              : {focus: Neo.emptyFn, getDomRect, style: {left: '40px', top: '20px', ...opacity === undefined ? {} : {opacity}}},
        removeAllNodes     : Neo.emptyFn,
        removeBodyCursorCls: Neo.emptyFn,
        styleConfig        : 'style'
    };

    Resizable.prototype.onDragStart.call(plugin, {path: []});

    plugin.dragZone.onDragCancel = () => {
        Resizable.prototype.onDragCancel.call(plugin);
        plugin.dragZone.dragProxy = null
    };

    return plugin
}

test.describe('Neo.plugin.Resizable gesture ends', () => {
    test('suspension fences pending bounds and a release after resume', async () => {
        let releaseBounds;

        const plugin = startedGesture(0.8, () => new Promise(resolve => {releaseBounds = resolve})),
              signal = plugin.resizeAbortController.signal;

        Resizable.prototype.afterSetSuspended.call(plugin, true, false);
        expect(signal.aborted).toBe(true);

        Resizable.prototype.afterSetSuspended.call(plugin, false, true);
        releaseBounds({width: 1200});
        await Promise.resolve();
        Resizable.prototype.onDragEnd.call(plugin, {});

        expect(plugin.boundaryContainerRect).toBeNull();
        expect(plugin.dragZone.dragProxy).toBeNull();
        expect(plugin.owner.style).toEqual({left: '40px', top: '20px', opacity: 0.8})
    });

    test('a release before proxy creation cancels the pending resize', () => {
        const plugin = startedGesture(0.8),
              signal = plugin.resizeAbortController.signal;

        plugin.dragZone.dragProxy = null;
        Resizable.prototype.onDragEnd.call(plugin, {});

        expect(signal.aborted).toBe(true);
        expect(plugin.owner.style).toEqual({left: '40px', top: '20px', opacity: 0.8})
    });

    test('suspending a pressed handle preserves the owner opacity', () => {
        const plugin = {owner: {style: {opacity: 0.8}}, removeAllNodes: Neo.emptyFn};

        Resizable.prototype.onMouseDown.call(plugin, {});
        expect(plugin.isDragging).toBe(true);

        Resizable.prototype.afterSetSuspended.call(plugin, true, false);
        expect(plugin.isDragging).toBe(false);
        expect(plugin.owner.style.opacity).toBe(0.8)
    });

    for (const opacity of [0.8, undefined]) {
        // null removes the key on a single-node owner, where a deleted key keeps the gesture's 0.3
        const kept = {opacity: opacity ?? null};

        test(`a release commits the preview's box and gives back the owner's opacity (${opacity ?? 'none'})`, () => {
            const plugin = startedGesture(opacity);

            expect(plugin.owner.style.opacity, 'the gesture dims the owner').toBe(0.3);

            Resizable.prototype.onDragEnd.call(plugin, {});

            expect(plugin.owner.style).toEqual({height: '300px', left: '40px', top: '20px', transform: 'none', width: '750px', ...kept})
        });

        test(`a cancel commits nothing and gives back the owner's opacity (${opacity ?? 'none'})`, () => {
            const plugin = startedGesture(opacity);

            Resizable.prototype.onDragCancel.call(plugin);

            expect(plugin.owner.style).toEqual({left: '40px', top: '20px', ...kept});
            expect(plugin.isDragging).toBe(false)
        })
    }
});

/**
 * @summary Returns all DomEventManager listeners registered for `ownerId` scoped to `scope`.
 * @param {String} ownerId
 * @param {Object} scope
 * @returns {Object[]}
 */
function scopedDomListeners(ownerId, scope) {
    const entries = DomEventManager.items[ownerId];

    if (!entries) {
        return []
    }

    return Object.values(entries).flat().filter(listener => listener.scope === scope)
}

/**
 * @summary Counts resize handle nodes currently present inside an owner's VDOM.
 * @param {Neo.component.Base} owner
 * @returns {Number}
 */
function countHandles(owner) {
    return JSON.stringify(owner.vdom).split('"neo-resizable"').length - 1
}

/**
 * @summary Simulates hovering near the right edge of a 200x100 component to inject the right handle.
 * @param {Neo.component.Base} owner
 * @param {Neo.plugin.Resizable} plugin
 */
function hoverRightEdge(owner, plugin) {
    plugin.onMouseMove({
        clientX: 198,
        clientY: 50,
        path   : [{
            cls : owner.vdom.cls,
            id  : owner.vdom.id,
            rect: {bottom: 100, height: 100, left: 0, right: 200, top: 0, width: 200, x: 0, y: 0}
        }]
    })
}

/**
 * @summary Builds a `drag:start` payload targeting `owner`'s root node and `document.body`.
 * @param {Neo.component.Base} owner
 * @param {Boolean} [includeBody=true]
 * @returns {Object}
 */
function dragStartEvent(owner, includeBody=true) {
    const path = [{
        cls    : owner.vdom.cls,
        id     : owner.vdom.id,
        rect   : {bottom: 100, height: 100, left: 0, right: 200, top: 0, width: 200, x: 0, y: 0},
        tagName: 'div'
    }];

    if (includeBody) {
        path.push({
            cls    : [],
            id     : 'document.body',
            rect   : {bottom: 800, height: 800, left: 0, right: 1200, top: 0, width: 1200, x: 0, y: 0},
            tagName: 'body'
        })
    }

    return {clientX: 198, clientY: 50, path, targetPath: path}
}

test.describe('Neo.plugin.Resizable lifecycle teardown', () => {
    const appName = 'PluginResizableTest';

    let deltas, origApplyDeltas, origDragDrop, owners, unregisteredZones;

    test.beforeEach(() => {
        deltas            = [];
        owners            = [];
        unregisteredZones = [];
        origApplyDeltas   = Neo.applyDeltas;
        origDragDrop      = Neo.main.addon.DragDrop;

        Neo.applyDeltas = async (windowId, payload) => {
            const list = Array.isArray(payload) ? payload : [payload];

            deltas.push(...list.map(delta => ({delta, windowId})))
        };

        Neo.main.addon.DragDrop = {
            registerZone  : () => {},
            setConfigs    : async () => ({boundaryContainerRect: {bottom: 800, height: 800, left: 0, right: 1200, top: 0, width: 1200}, fixedOrigin: null}),
            unregisterZone: payload => unregisteredZones.push(payload)
        }
    });

    test.afterEach(() => {
        owners.forEach(owner => !owner.isDestroyed && owner.destroy());
        Neo.applyDeltas         = origApplyDeltas;
        Neo.main.addon.DragDrop = origDragDrop
    });

    /**
     * @summary Creates a tracked Component with a Resizable plugin and registers it for automatic cleanup.
     * @param {Object} [ownerConfig={}]
     * @param {Object} [pluginConfig={}]
     * @returns {{owner: Neo.component.Base, plugin: Neo.plugin.Resizable}}
     */
    function createResizableOwner(ownerConfig={}, pluginConfig={}) {
        const owner = Neo.create(Component, {
            appName,
            cls     : ['neo-box'],
            windowId: 1,
            ...ownerConfig,
            plugins : [{
                module       : Resizable,
                delegationCls: 'neo-box',
                ...pluginConfig
            }]
        });

        owners.push(owner);

        return {owner, plugin: owner.getPlugin('resizable')}
    }

    test('standalone plugin.destroy() destroys DragZone with zero InstanceManager leaks', () => {
        const zonesBefore     = new Set(InstanceManager.items.filter(item => item instanceof DragZone).map(item => item.id)),
              {owner, plugin} = createResizableOwner();

        hoverRightEdge(owner, plugin);
        plugin.onDragStart(dragStartEvent(owner));

        const {dragZone} = plugin;

        expect(dragZone).toBeInstanceOf(DragZone);
        expect(InstanceManager.get(dragZone.id)).toBe(dragZone);

        // End the gesture cleanly first so we verify idle teardown of the retained DragZone
        plugin.onDragCancel();
        expect(dragZone.isDestroyed).toBeFalsy();

        plugin.destroy();

        const leakedZones = InstanceManager.items.filter(item => item instanceof DragZone && !zonesBefore.has(item.id));

        expect(dragZone.isDestroyed).toBe(true);
        expect(plugin.dragZone).toBeNull();
        expect(InstanceManager.get(dragZone.id)).toBeNull();
        expect(leakedZones).toEqual([]);
        expect(unregisteredZones.some(entry => entry.dragZoneId === dragZone.id)).toBe(true)
    });

    test('owner.destroy() destroys DragZone with zero InstanceManager leaks', () => {
        const zonesBefore     = new Set(InstanceManager.items.filter(item => item instanceof DragZone).map(item => item.id)),
              {owner, plugin} = createResizableOwner();

        hoverRightEdge(owner, plugin);
        plugin.onDragStart(dragStartEvent(owner));

        const {dragZone} = plugin;

        expect(dragZone).toBeInstanceOf(DragZone);

        owner.destroy();

        const leakedZones = InstanceManager.items.filter(item => item instanceof DragZone && !zonesBefore.has(item.id));

        expect(plugin.isDestroyed).toBe(true);
        expect(dragZone.isDestroyed).toBe(true);
        expect(plugin.dragZone).toBeNull();
        expect(InstanceManager.get(dragZone.id)).toBeNull();
        expect(leakedZones).toEqual([])
    });

    test('standalone plugin.destroy() mid-gesture aborts controller, tears down proxy, cleans body cursor, restores opacity, removes handles, and detaches all 7 DOM listeners', async () => {
        const {owner, plugin} = createResizableOwner(
            {
                domListeners: [{click: Neo.emptyFn, scope: undefined}],
                style       : {opacity: 0.8}
            },
            {styleConfig: 'style'}
        );

        expect(scopedDomListeners(owner.id, plugin)).toHaveLength(7);

        hoverRightEdge(owner, plugin);
        expect(countHandles(owner)).toBe(1);
        expect(plugin.currentNodeName).toBe('right');

        plugin.onDragStart(dragStartEvent(owner));

        const {dragZone} = plugin,
              {signal}   = plugin.resizeAbortController,
              proxy      = Neo.create(Component, {appName, windowId: 1});

        dragZone.dragProxy = proxy;

        expect(owner.style.opacity).toBe(0.3);
        expect(deltas.some(({delta}) => delta.id === 'document.body' && delta.cls?.add?.includes('neo-cursor-e-resize'))).toBe(true);

        deltas.length = 0;

        let   controllerDuringDragZoneDestroy = 'not-checked';
        const origDragZoneDestroy             = dragZone.destroy.bind(dragZone);

        dragZone.destroy = (...args) => {
            controllerDuringDragZoneDestroy = plugin.resizeAbortController;
            return origDragZoneDestroy(...args)
        };

        plugin.destroy();

        expect(plugin.suspended).toBe(true);
        expect(signal.aborted).toBe(true);
        expect(controllerDuringDragZoneDestroy).toBeNull();
        expect(plugin.resizeAbortController).toBeFalsy();
        expect(plugin.boundaryContainerRect).toBeNull();
        expect(plugin.initialRect).toBeNull();
        expect(plugin.isDragging).toBe(false);
        expect(plugin.dragZone).toBeNull();
        expect(dragZone.isDestroyed).toBe(true);
        expect(dragZone.dragProxy).toBeNull();
        expect(proxy.isDestroyed).toBe(true);
        expect(InstanceManager.get(dragZone.id)).toBeNull();
        expect(InstanceManager.get(proxy.id)).toBeNull();
        expect(deltas.some(({delta}) => delta.id === 'document.body' && delta.cls?.remove?.includes('neo-cursor-e-resize'))).toBe(true);
        expect(owner.style.opacity).toBe(0.8);
        expect(countHandles(owner)).toBe(0);
        expect(scopedDomListeners(owner.id, plugin)).toEqual([]);
        expect(DomEventManager.items[owner.id]?.click).toHaveLength(1);
        expect(owner.getPlugin('resizable')).toBeNull();

        await expect.poll(() => deltas.some(({delta}) => delta.action === 'removeNode' && delta.id === proxy.id)).toBe(true)
    });

    test('standalone plugin.destroy() mid-gesture restores undefined initial opacity to null', () => {
        const {owner, plugin} = createResizableOwner({}, {styleConfig: 'style'});

        hoverRightEdge(owner, plugin);
        plugin.onDragStart(dragStartEvent(owner));

        expect(owner.style.opacity).toBe(0.3);

        plugin.destroy();

        expect(owner.style.opacity).toBeNull();
        expect(scopedDomListeners(owner.id, plugin)).toEqual([])
    });

    test('standalone idle plugin.destroy() removes handles and detaches all 7 DOM listeners without touching owner opacity', () => {
        const {owner, plugin} = createResizableOwner({style: {opacity: 0.8}}, {styleConfig: 'style'});

        expect(scopedDomListeners(owner.id, plugin)).toHaveLength(7);

        hoverRightEdge(owner, plugin);
        plugin.onMouseDown({});
        expect(countHandles(owner)).toBe(1);
        expect(plugin.isDragging).toBe(true);

        deltas.length = 0;

        plugin.destroy();

        expect(plugin.isDragging).toBe(false);
        expect(owner.style.opacity).toBe(0.8);
        expect(countHandles(owner)).toBe(0);
        expect(scopedDomListeners(owner.id, plugin)).toEqual([]);
        expect(deltas.filter(({delta}) => delta.id === 'document.body')).toEqual([])
    });

    test('owner.destroy() mid-gesture aborts controller, removes body cursor class, tears down proxy, and does not write owner styleConfig', async () => {
        const {owner, plugin} = createResizableOwner({style: {opacity: 0.8}}, {styleConfig: 'style'});

        hoverRightEdge(owner, plugin);
        plugin.onDragStart(dragStartEvent(owner));

        const {dragZone} = plugin,
              {signal}   = plugin.resizeAbortController,
              proxy      = Neo.create(Component, {appName, windowId: 1}),
              styleCalls = [],
              origAfter  = owner.afterSetStyle.bind(owner);

        dragZone.dragProxy  = proxy;
        owner.afterSetStyle = (...args) => {
            styleCalls.push(args);
            return origAfter(...args)
        };

        deltas.length = 0;

        owner.destroy();

        expect(signal.aborted).toBe(true);
        expect(styleCalls).toEqual([]);
        expect(dragZone.isDestroyed).toBe(true);
        expect(proxy.isDestroyed).toBe(true);
        expect(InstanceManager.get(dragZone.id)).toBeNull();
        expect(InstanceManager.get(proxy.id)).toBeNull();
        expect(deltas.some(({delta}) => delta.id === 'document.body' && delta.cls?.remove?.includes('neo-cursor-e-resize'))).toBe(true);
        expect(scopedDomListeners(owner.id, plugin)).toEqual([]);

        await expect.poll(() => deltas.some(({delta}) => delta.action === 'removeNode' && delta.id === proxy.id)).toBe(true)
    })
});

test.describe('Neo.plugin.Resizable defensive guards', () => {
    const appName = 'PluginResizableTest';

    let deltas, origApplyDeltas, origDragDrop, owners;

    test.beforeEach(() => {
        deltas          = [];
        owners          = [];
        origApplyDeltas = Neo.applyDeltas;
        origDragDrop    = Neo.main.addon.DragDrop;

        Neo.applyDeltas = async (windowId, payload) => {
            const list = Array.isArray(payload) ? payload : [payload];

            deltas.push(...list.map(delta => ({delta, windowId})))
        };

        Neo.main.addon.DragDrop = {
            registerZone  : () => {},
            setConfigs    : async () => ({boundaryContainerRect: {bottom: 800, height: 800, left: 0, right: 1200, top: 0, width: 1200}, fixedOrigin: null}),
            unregisterZone: () => {}
        }
    });

    test.afterEach(() => {
        owners.forEach(owner => !owner.isDestroyed && owner.destroy());
        Neo.applyDeltas         = origApplyDeltas;
        Neo.main.addon.DragDrop = origDragDrop
    });

    test('onDragStart initializes vdom.style when owner.vdom.style is undefined or null', () => {
        // 1. owner.vdom.style is undefined (already dimmed to 0.3 so afterSetStyle does not recreate vdom.style)
        const undefinedStyleOwner = Neo.create(Component, {
            appName,
            cls     : ['neo-box'],
            style   : {opacity: 0.3},
            windowId: 1,
            plugins : [{
                module       : Resizable,
                delegationCls: 'neo-box',
                styleConfig  : 'style'
            }]
        });

        owners.push(undefinedStyleOwner);
        delete undefinedStyleOwner.vdom.style;

        const undefinedStylePlugin = undefinedStyleOwner.getPlugin('resizable');

        expect(undefinedStyleOwner.vdom.style).toBeUndefined();
        expect(() => undefinedStylePlugin.onDragStart(dragStartEvent(undefinedStyleOwner))).not.toThrow();
        expect(undefinedStylePlugin.dragZone).toBeInstanceOf(DragZone);
        expect(undefinedStylePlugin.dragZone.dragElement.style).toEqual({opacity: 0.7});

        // 2. owner.vdom.style is explicitly null
        const nullStyleOwner = Neo.create(Component, {
            appName,
            cls     : ['neo-box'],
            style   : {opacity: 0.3},
            windowId: 1,
            plugins : [{
                module       : Resizable,
                delegationCls: 'neo-box',
                styleConfig  : 'style'
            }]
        });

        owners.push(nullStyleOwner);
        nullStyleOwner.vdom.style = null;

        const nullStylePlugin = nullStyleOwner.getPlugin('resizable');

        expect(() => nullStylePlugin.onDragStart(dragStartEvent(nullStyleOwner))).not.toThrow();
        expect(nullStylePlugin.dragZone).toBeInstanceOf(DragZone);
        expect(nullStylePlugin.dragZone.dragElement.style).toEqual({opacity: 0.7})
    });

    test('getDomRect resolving after destroy does not mutate boundaryContainerRect', async () => {
        let resolveAfterPluginDestroy, resolveAfterOwnerDestroy;

        // 1. Resolves after standalone plugin.destroy()
        const owner1 = Neo.create(Component, {
            appName,
            cls     : ['neo-box'],
            windowId: 1,
            plugins : [{
                module             : Resizable,
                boundaryContainerId: 'workspace-1',
                delegationCls      : 'neo-box'
            }]
        });

        owners.push(owner1);
        owner1.getDomRect = () => new Promise(resolve => {resolveAfterPluginDestroy = resolve});

        const plugin1 = owner1.getPlugin('resizable');

        plugin1.onDragStart(dragStartEvent(owner1, false));
        plugin1.destroy();

        resolveAfterPluginDestroy({bottom: 700, height: 700, left: 0, right: 900, top: 0, width: 900});
        await Promise.resolve();

        expect(plugin1.boundaryContainerRect).toBeNull();

        // 2. Resolves after owner.destroy()
        const owner2 = Neo.create(Component, {
            appName,
            cls     : ['neo-box'],
            windowId: 1,
            plugins : [{
                module             : Resizable,
                boundaryContainerId: 'workspace-2',
                delegationCls      : 'neo-box'
            }]
        });

        owners.push(owner2);
        owner2.getDomRect = () => new Promise(resolve => {resolveAfterOwnerDestroy = resolve});

        const plugin2 = owner2.getPlugin('resizable');

        plugin2.onDragStart(dragStartEvent(owner2, false));
        owner2.destroy();

        resolveAfterOwnerDestroy({bottom: 700, height: 700, left: 0, right: 900, top: 0, width: 900});
        await Promise.resolve();

        expect(plugin2.boundaryContainerRect).toBeNull()
    });

    test('addBodyCursorCls and removeBodyCursorCls are no-ops when currentNodeName is null', () => {
        const owner = Neo.create(Component, {
            appName,
            cls     : ['neo-box'],
            windowId: 1,
            plugins : [{
                module       : Resizable,
                delegationCls: 'neo-box'
            }]
        });

        owners.push(owner);

        const plugin = owner.getPlugin('resizable');

        expect(plugin.currentNodeName).toBeNull();

        plugin.addBodyCursorCls();
        plugin.removeBodyCursorCls();

        expect(deltas).toEqual([])
    })
});

test.describe('Neo.plugin.Resizable config sync on drag end', () => {
    const appName = 'PluginResizableTest';

    let origApplyDeltas, origDragDrop, owners;

    test.beforeEach(() => {
        owners          = [];
        origApplyDeltas = Neo.applyDeltas;
        origDragDrop    = Neo.main.addon.DragDrop;

        Neo.applyDeltas = async () => {};

        Neo.main.addon.DragDrop = {
            registerZone  : () => {},
            setConfigs    : async () => ({boundaryContainerRect: {bottom: 800, height: 800, left: 0, right: 1200, top: 0, width: 1200}, fixedOrigin: null}),
            unregisterZone: () => {}
        }
    });

    test.afterEach(() => {
        owners.forEach(owner => !owner.isDestroyed && owner.destroy());
        Neo.applyDeltas         = origApplyDeltas;
        Neo.main.addon.DragDrop = origDragDrop
    });

    /**
     * @summary Creates a mounted Component whose `style` precedes `width`/`height` in `vdom` and equips it with Resizable.
     * @param {Object} [ownerConfig={}]
     * @returns {{owner: Neo.component.Base, plugin: Neo.plugin.Resizable}}
     */
    function createSyncFixture(ownerConfig={}) {
        const owner = Neo.create(Component, {
            appName,
            cls     : ['neo-box'],
            height  : 480,
            style   : {zIndex: 101},
            width   : 720,
            windowId: 1,
            ...ownerConfig,
            plugins : [{
                module       : Resizable,
                delegationCls: 'neo-box',
                styleConfig  : 'style'
            }]
        });

        owners.push(owner);

        const plugin = owner.getPlugin('resizable');

        plugin.dragZone = {
            id       : `${owner.id}-mock-dragzone`,
            dragProxy: {style: {height: '480px', left: '40px', top: '20px', width: '720px'}},
            destroy() {},
            dragEnd() {},
            dragStart() {},
            onDragCancel() {
                plugin.onDragCancel();
                this.dragProxy = null
            }
        };

        return {owner, plugin}
    }

    for (const edge of ['right', 'left']) {
        test(`${edge}-edge resize syncs owner.width and vnode without modifying owner.height`, () => {
            const {owner, plugin} = createSyncFixture();

            plugin.currentNodeName = edge;
            plugin.onDragStart(dragStartEvent(owner));
            plugin.dragZone.dragProxy.style = {height: '480px', left: '20px', top: '20px', width: '600px'};
            plugin.onDragEnd({});

            expect(owner.width).toBe(600);
            expect(owner.height).toBe(480);
            expect(VdomHelper.createVnode(owner.vdom).style).toMatchObject({height: '480px', width: '600px'});

            // Auto-height owner (height: null) must stay null on horizontal-only resize
            const auto = createSyncFixture({height: null});

            auto.plugin.currentNodeName = edge;
            auto.plugin.onDragStart(dragStartEvent(auto.owner));
            auto.plugin.dragZone.dragProxy.style = {height: '300px', left: '20px', top: '20px', width: '580px'};
            auto.plugin.onDragEnd({});

            expect(auto.owner.width).toBe(580);
            expect(auto.owner.height).toBeNull();
            expect(VdomHelper.createVnode(auto.owner.vdom).style.width).toBe('580px')
        })
    }

    for (const edge of ['bottom', 'top']) {
        test(`${edge}-edge resize syncs owner.height and vnode without modifying owner.width`, () => {
            const {owner, plugin} = createSyncFixture();

            plugin.currentNodeName = edge;
            plugin.onDragStart(dragStartEvent(owner));
            plugin.dragZone.dragProxy.style = {height: '360px', left: '40px', top: '30px', width: '720px'};
            plugin.onDragEnd({});

            expect(owner.height).toBe(360);
            expect(owner.width).toBe(720);
            expect(VdomHelper.createVnode(owner.vdom).style).toMatchObject({height: '360px', width: '720px'})
        })
    }

    test('corner resize syncs both owner.width and owner.height in one batched set() call', () => {
        const {owner, plugin} = createSyncFixture(),
              origSet         = owner.set.bind(owner),
              setCalls        = [];

        owner.set = values => {
            setCalls.push({...values});
            return origSet(values)
        };

        plugin.currentNodeName = 'bottom-right';
        plugin.onDragStart(dragStartEvent(owner));
        plugin.dragZone.dragProxy.style = {height: '350px', left: '40px', top: '20px', width: '590px'};
        plugin.onDragEnd({});

        expect(setCalls).toHaveLength(1);
        expect(setCalls[0]).toMatchObject({height: 350, width: 590});
        expect(owner.width).toBe(590);
        expect(owner.height).toBe(350);
        expect(VdomHelper.createVnode(owner.vdom).style).toMatchObject({height: '350px', width: '590px'})
    });

    test('onDragCancel writes neither owner.width nor owner.height', () => {
        const {owner, plugin} = createSyncFixture();

        plugin.currentNodeName = 'bottom-right';
        plugin.onDragStart(dragStartEvent(owner));
        plugin.dragZone.dragProxy.style = {height: '350px', left: '40px', top: '20px', width: '590px'};
        plugin.onDragCancel();

        expect(owner.width).toBe(720);
        expect(owner.height).toBe(480);
        expect(VdomHelper.createVnode(owner.vdom).style).toMatchObject({height: '480px', width: '720px'})
    })
});
