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

    test('standalone plugin.destroy() unsubscribes and destroys DragZone with zero InstanceManager leaks', () => {
        const zonesBefore     = new Set(InstanceManager.items.filter(item => item instanceof DragZone).map(item => item.id)),
              {owner, plugin} = createResizableOwner();

        hoverRightEdge(owner, plugin);
        plugin.onDragStart(dragStartEvent(owner));

        const {dragZone} = plugin,
              unCalls    = [],
              origUn     = dragZone.un.bind(dragZone);

        expect(dragZone).toBeInstanceOf(DragZone);
        expect(InstanceManager.get(dragZone.id)).toBe(dragZone);

        dragZone.un = (...args) => {
            unCalls.push(args);
            return origUn(...args)
        };

        // End the gesture cleanly first so we verify idle teardown of the retained DragZone
        plugin.onDragCancel();
        expect(dragZone.isDestroyed).toBeFalsy();

        plugin.destroy();

        const leakedZones = InstanceManager.items.filter(item => item instanceof DragZone && !zonesBefore.has(item.id));

        expect(unCalls).toContainEqual(['dragCancel', plugin.onDragCancel, plugin]);
        expect(dragZone.isDestroyed).toBe(true);
        expect(plugin.dragZone).toBeNull();
        expect(InstanceManager.get(dragZone.id)).toBeNull();
        expect(leakedZones).toEqual([]);
        expect(unregisteredZones.some(entry => entry.dragZoneId === dragZone.id)).toBe(true)
    });

    test('owner.destroy() unsubscribes and destroys DragZone with zero InstanceManager leaks', () => {
        const zonesBefore     = new Set(InstanceManager.items.filter(item => item instanceof DragZone).map(item => item.id)),
              {owner, plugin} = createResizableOwner();

        hoverRightEdge(owner, plugin);
        plugin.onDragStart(dragStartEvent(owner));

        const {dragZone} = plugin,
              unCalls    = [],
              origUn     = dragZone.un.bind(dragZone);

        expect(dragZone).toBeInstanceOf(DragZone);

        dragZone.un = (...args) => {
            unCalls.push(args);
            return origUn(...args)
        };

        owner.destroy();

        const leakedZones = InstanceManager.items.filter(item => item instanceof DragZone && !zonesBefore.has(item.id));

        expect(plugin.isDestroyed).toBe(true);
        expect(unCalls).toContainEqual(['dragCancel', plugin.onDragCancel, plugin]);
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

    test('getDomRect resolving or rejecting after destroy/abort neither mutates state nor emits unhandled rejections', async () => {
        const unhandled   = [],
              onRejection = reason => unhandled.push(reason);

        process.on('unhandledRejection', onRejection);

        try {
            let resolveRect, rejectAfterDestroy, rejectAfterSuspend;

            // 1. Resolves after plugin.destroy()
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
            owner1.getDomRect = () => new Promise(resolve => {resolveRect = resolve});

            const plugin1 = owner1.getPlugin('resizable');

            plugin1.onDragStart(dragStartEvent(owner1, false));
            plugin1.destroy();

            resolveRect({bottom: 700, height: 700, left: 0, right: 900, top: 0, width: 900});
            await Promise.resolve();

            expect(plugin1.boundaryContainerRect).toBeNull();

            // 2. Rejects after plugin.destroy()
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
            owner2.getDomRect = () => new Promise((resolve, reject) => {rejectAfterDestroy = reject});

            const plugin2 = owner2.getPlugin('resizable');

            plugin2.onDragStart(dragStartEvent(owner2, false));
            plugin2.destroy();

            rejectAfterDestroy(new Error('window departed'));

            // 3. Rejects after suspension abort
            const owner3 = Neo.create(Component, {
                appName,
                cls     : ['neo-box'],
                windowId: 1,
                plugins : [{
                    module             : Resizable,
                    boundaryContainerId: 'workspace-3',
                    delegationCls      : 'neo-box'
                }]
            });

            owners.push(owner3);
            owner3.getDomRect = () => new Promise((resolve, reject) => {rejectAfterSuspend = reject});

            const plugin3 = owner3.getPlugin('resizable');

            plugin3.onDragStart(dragStartEvent(owner3, false));
            plugin3.suspended = true;

            rejectAfterSuspend(new Error('suspended abort'));

            await new Promise(resolve => setTimeout(resolve, 0));

            expect(unhandled).toEqual([])
        } finally {
            process.off('unhandledRejection', onRejection)
        }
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
    });

    test('onDragMove with missing initialRect and onMouseLeave with empty/malformed path do not throw', () => {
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

        // Active gesture with a handle name and dragProxy, but no initialRect
        plugin.currentNodeName       = 'bottom-right';
        plugin.resizeAbortController = new AbortController();
        plugin.dragZone              = {
            destroy  : Neo.emptyFn,
            dragProxy: {wrapperStyle: {}}
        };

        expect(() => plugin.onDragMove({clientX: 300, clientY: 250})).not.toThrow();

        // Reset dragging state for onMouseLeave
        plugin.resizeAbortController = null;
        plugin.isDragging            = false;

        expect(() => plugin.onMouseLeave({path: []})).not.toThrow();
        expect(() => plugin.onMouseLeave({path: [{}]})).not.toThrow();
        expect(() => plugin.onMouseLeave({})).not.toThrow()
    })
});
