import {setup} from '../../setup.mjs';

const appName = 'ZoneTeardownAndDisableTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect}    from '@playwright/test';
import Neo               from '../../../../src/Neo.mjs';
import * as core         from '../../../../src/core/_export.mjs';
import Component         from '../../../../src/component/Base.mjs';
import Container         from '../../../../src/container/Base.mjs';
import ContainerDragZone from '../../../../src/draggable/container/DragZone.mjs';
import ContainerSortZone from '../../../../src/draggable/container/SortZone.mjs';
import Dialog            from '../../../../src/dialog/Base.mjs';
import DomEventManager   from '../../../../src/manager/DomEvent.mjs';
import DropZone          from '../../../../src/draggable/DropZone.mjs';
import InstanceManager   from '../../../../src/manager/Instance.mjs';
import List              from '../../../../src/list/Base.mjs';
import Rectangle         from '../../../../src/util/Rectangle.mjs';
import Store             from '../../../../src/data/Store.mjs';
import TreeList          from '../../../../src/tree/List.mjs';
import '../../../../src/vdom/Helper.mjs';

/**
 * @summary Flushes lazy `import()` promises and queued microtasks so async zone hooks settle.
 * @returns {Promise<void>}
 */
async function flushLazyImports() {
    for (let i = 0; i < 6; i++) {
        await new Promise(resolve => setTimeout(resolve, 20))
    }
}

/**
 * @summary Returns the event names currently attached to `component.domListeners`.
 * @param {Neo.component.Base} component
 * @returns {String[]}
 */
function domListenerNames(component) {
    const reserved = new Set(['bubble', 'delegate', 'local', 'priority', 'scope', 'vnodeId']);

    return (component.domListeners || []).flatMap(entry =>
        Object.keys(entry).filter(key => !reserved.has(key))
    )
}

/**
 * @summary Returns the event names currently registered in `DomEventManager.items` for `component`.
 * @param {Neo.component.Base} component
 * @returns {String[]}
 */
function registeredDomEventNames(component) {
    return Object.entries(DomEventManager.items[component.id] || {})
        .filter(([, handlers]) => handlers.length > 0)
        .map(([eventName]) => eventName)
}

test.describe('Draggable & droppable zone teardown, runtime disable, and tree key safety (#24884)', () => {
    test('container.Base#destroy() destroys and nulls its sortZone', async () => {
        const container = Neo.create(Container, {
            appName,
            dragResortable: true,
            items         : [
                {ntype: 'component', text: 'A'},
                {ntype: 'component', text: 'B'}
            ]
        });

        await flushLazyImports();

        const {sortZone} = container;

        expect(sortZone).toBeTruthy();
        expect(InstanceManager.get(sortZone.id)).toBe(sortZone);

        container.destroy();

        expect(sortZone.isDestroyed).toBe(true);
        expect(container.sortZone).toBeNull();
        expect(InstanceManager.get(sortZone.id)).toBeNull()
    });

    for (const stage of ['getDomRect', 'setConfigs']) {
        test(`container.Base#destroy() mid-dragStart (${stage} pending) rejects cleanly with Neo.isDestroyed and leaks no proxy or zone`, async () => {
            const addon          = Neo.main.addon.DragDrop,
                  origSetConfigs = Object.getOwnPropertyDescriptor(addon, 'setConfigs'),
                  proxyCount     = () => [...InstanceManager.map.values()].filter(item => item?.ntype?.includes('dragproxy')).length,
                  beforeProxies  = proxyCount();

            const container = Neo.create(Container, {
                appName,
                dragResortable: true,
                sortZoneConfig: {module: ContainerSortZone},
                items         : [
                    {ntype: 'component', text: 'A'},
                    {ntype: 'component', text: 'B'}
                ]
            });

            await flushLazyImports();

            const {sortZone}  = container,
                  [itemA]     = container.items,
                  rectStarted = Promise.withResolvers(),
                  rectGate    = Promise.withResolvers(),
                  cfgStarted  = Promise.withResolvers(),
                  cfgGate     = Promise.withResolvers(),
                  dragStarts  = [];

            let setConfigsCalls = 0;

            sortZone.on('dragStart', data => dragStarts.push(data));

            container.getDomRect = ids => {
                rectStarted.resolve();

                if (stage === 'getDomRect') {
                    return rectGate.promise
                }

                return Promise.resolve(ids.map((id, index) => new Rectangle(
                    index === 0 ? 0 : (index - 1) * 100,
                    0,
                    index === 0 ? 200 : 100,
                    40
                )))
            };

            addon.setConfigs = () => {
                setConfigsCalls++;
                cfgStarted.resolve();

                if (stage === 'setConfigs') {
                    return cfgGate.promise
                }

                return Promise.resolve({boundaryContainerRect: new Rectangle(0, 0, 200, 40)})
            };

            try {
                const startPromise = sortZone.startDrag({
                    clientX   : 25,
                    clientY   : 20,
                    path      : [{id: itemA.id, cls: ['neo-draggable'], rect: new Rectangle(0, 0, 100, 40)}],
                    targetPath: []
                });

                await (stage === 'getDomRect' ? rectStarted.promise : cfgStarted.promise);

                container.destroy();

                await expect(startPromise).rejects.toBe(Neo.isDestroyed);

                // Settling the superseded async call afterwards must not throw, create visuals, or fire dragStart
                rectGate.resolve([
                    new Rectangle(0, 0, 200, 40),
                    new Rectangle(0, 0, 100, 40),
                    new Rectangle(100, 0, 100, 40)
                ]);
                cfgGate.resolve({boundaryContainerRect: new Rectangle(0, 0, 200, 40)});
                await new Promise(resolve => setTimeout(resolve, 20));

                expect(sortZone.isDestroyed).toBe(true);
                expect(container.sortZone).toBeNull();
                expect(InstanceManager.get(sortZone.id)).toBeNull();
                expect(sortZone.dragProxy).toBeNull();
                expect(sortZone.dragPlaceholder).toBeNull();
                expect(dragStarts).toHaveLength(0);
                expect(proxyCount()).toBe(beforeProxies);

                if (stage === 'getDomRect') {
                    expect(setConfigsCalls).toBe(0)
                }
            } finally {
                !container.isDestroyed && container.destroy();

                if (origSetConfigs) Object.defineProperty(addon, 'setConfigs', origSetConfigs);
                else delete addon.setConfigs
            }
        })
    }

    test('container.DragZone#isDragEnabled reads owner.draggable while container.SortZone overrides via isResortable()', () => {
        const container = Neo.create(Container, {
            appName,
            draggable     : false,
            dragResortable: false,
            items         : [{ntype: 'component', text: 'One'}]
        });

        const dragZone = Neo.create(ContainerDragZone, {appName, owner: container}),
              sortZone = Neo.create(ContainerSortZone, {appName, owner: container});

        container.sortZone = sortZone;

        try {
            expect(dragZone.isDragEnabled()).toBe(false);
            expect(sortZone.isDragEnabled()).toBe(false);

            container.draggable = true;
            expect(dragZone.isDragEnabled()).toBe(true);
            expect(sortZone.isDragEnabled()).toBe(false);

            container.draggable      = false;
            container.dragResortable = true;
            expect(dragZone.isDragEnabled()).toBe(false);
            expect(sortZone.isDragEnabled()).toBe(true)
        } finally {
            dragZone.destroy();
            !sortZone.isDestroyed && sortZone.destroy();
            container.destroy()
        }
    });

    test('container.Base#destroy() defers sortZone teardown while dragEndActive is true and destroys it once onDragEnd settles', async () => {
        const container = Neo.create(Container, {
            appName,
            dragResortable: true,
            sortZoneConfig: {module: ContainerSortZone},
            items         : [
                {ntype: 'component', text: 'A'},
                {ntype: 'component', text: 'B'}
            ]
        });

        await flushLazyImports();

        const {sortZone} = container,
              started    = Promise.withResolvers(),
              gate       = Promise.withResolvers();

        let processDragEndCompleted = false;

        sortZone.processDragEnd = async () => {
            started.resolve();
            await gate.promise;
            if (sortZone.isDestroying || sortZone.isDestroyed) {
                return
            }
            processDragEndCompleted = true
        };

        const dragEndPromise = sortZone.onDragEnd({});

        await started.promise;
        expect(sortZone.dragEndActive).toBe(true);

        // Destroying the owner mid-dragEnd defers zone teardown so processDragEnd can finish
        container.destroy();

        expect(container.sortZone).toBeNull();
        expect(sortZone.destroyOnDragEnd).toBe(true);
        expect(sortZone.isDestroyed).toBeFalsy();
        expect(InstanceManager.get(sortZone.id)).toBe(sortZone);

        gate.resolve();
        await dragEndPromise;

        expect(processDragEndCompleted).toBe(true);
        expect(sortZone.isDestroyed).toBe(true);
        expect(InstanceManager.get(sortZone.id)).toBeNull()
    });

    test('dialog.Base#destroy() destroys and nulls its dragZone and active dragProxy', async () => {
        const dialog = Neo.create(Dialog, {
            appName,
            autoInitVnode: false,
            autoMount    : false,
            draggable    : true,
            resizable    : false,
            windowId     : 'test-win-1'
        });

        await flushLazyImports();

        const addon           = Neo.main.addon.DragDrop,
              origSetConfigs  = addon.setConfigs,
              origApplyDeltas = Neo.applyDeltas,
              removedIds      = [];

        addon.setConfigs = async () => ({boundaryContainerRect: null});
        Neo.applyDeltas  = async (windowId, deltas) => {
            for (const delta of [deltas].flat()) {
                delta?.action === 'removeNode' && removedIds.push(delta.id)
            }
        };

        try {
            dialog.onDragStart({
                clientX   : 20,
                clientY   : 20,
                gestureId : 1,
                path      : [{id: dialog.id, rect: {height: 100, left: 0, top: 0, width: 200, x: 0, y: 0}}],
                targetPath: []
            });

            const {dragZone} = dialog;

            expect(dragZone).toBeTruthy();

            const proxy = Neo.create(Component, {appName});

            dragZone.dragProxy = proxy;

            dialog.destroy();

            expect(dragZone.isDestroyed).toBe(true);
            expect(dialog.dragZone).toBeNull();
            expect(InstanceManager.get(dragZone.id)).toBeNull();
            expect(proxy.isDestroyed).toBe(true);
            await expect.poll(() => removedIds).toContain(proxy.id)
        } finally {
            addon.setConfigs = origSetConfigs;
            Neo.applyDeltas  = origApplyDeltas;
            !dialog.isDestroyed && dialog.destroy()
        }
    });

    test('DropZone#destroy() detaches drop DOM listeners from a live owner without removing unrelated listeners', () => {
        const onClick = () => {},
              owner   = Neo.create(Component, {
                  appName,
                  domListeners: [{click: onClick}],
                  droppable   : false
              });

        try {
            const dropZone = Neo.create(DropZone, {appName, owner});

            expect(domListenerNames(owner)).toEqual(expect.arrayContaining(['click', 'drop', 'drop:enter', 'drop:leave']));
            expect(registeredDomEventNames(owner)).toEqual(expect.arrayContaining(['click', 'drop', 'drop:enter', 'drop:leave']));

            dropZone.destroy();

            expect(dropZone.isDestroyed).toBe(true);
            expect(domListenerNames(owner)).toEqual(['click']);
            expect(registeredDomEventNames(owner)).toEqual(['click'])
        } finally {
            owner.destroy()
        }
    });

    test('container.SortZone / container.DragZone#destroy() detaches DOM and insert/itemsCreated listeners from a live owner', () => {
        const onClick   = () => {},
              container = Neo.create(Container, {
                  appName,
                  domListeners: [{click: onClick}],
                  items       : [{ntype: 'component', text: 'One'}]
              });

        try {
            container.dragResortable = false;

            const sortZone = Neo.create(ContainerSortZone, {appName, owner: container});

            expect(domListenerNames(container)).toEqual(expect.arrayContaining(['click', 'drag:end', 'drag:move', 'drag:start']));
            expect(registeredDomEventNames(container)).toEqual(expect.arrayContaining(['click', 'drag:end', 'drag:move', 'drag:start']));
            expect(container.toJSON().listeners.insert).toHaveLength(1);
            expect(container.toJSON().listeners.itemsCreated).toHaveLength(1);

            sortZone.destroy();

            expect(domListenerNames(container)).toEqual(['click']);
            expect(registeredDomEventNames(container)).toEqual(['click']);
            expect(container.toJSON().listeners.insert).toBeUndefined();
            expect(container.toJSON().listeners.itemsCreated).toBeUndefined();

            const added = container.add({ntype: 'component', text: 'Two'}, true);

            container.fire('insert', {index: 1, item: added});
            container.fire('itemsCreated', {id: container.id, items: container.items});

            expect(added.wrapperCls).not.toContain('neo-draggable')
        } finally {
            container.destroy()
        }
    });

    test('list.DragZone#destroy() detaches live-owner DOM listeners and ALWAYS unsubscribes from a shared store', async () => {
        const sharedStore = Neo.create(Store, {
            model: {
                fields: [
                    {name: 'id',   type: 'String'},
                    {name: 'name', type: 'String'}
                ]
            },
            data: [{id: 'a', name: 'Alpha'}]
        });

        const liveList  = Neo.create(List, {appName, draggable: true, store: sharedStore}),
              dyingList = Neo.create(List, {appName, draggable: true, store: sharedStore});

        try {
            await flushLazyImports();

            const liveZone  = liveList.dragZone,
                  dyingZone = dyingList.dragZone;

            expect(liveZone).toBeTruthy();
            expect(dyingZone).toBeTruthy();
            expect(domListenerNames(liveList)).toEqual(expect.arrayContaining(['click', 'drag:end', 'drag:start']));

            // Standalone zone destroy on a live owner detaches drag DOM listeners and store load listener
            liveZone.destroy();

            expect(domListenerNames(liveList)).not.toContain('drag:end');
            expect(domListenerNames(liveList)).not.toContain('drag:start');
            expect(domListenerNames(liveList)).toContain('click');
            expect(registeredDomEventNames(liveList)).not.toContain('drag:end');
            expect(registeredDomEventNames(liveList)).not.toContain('drag:start');
            expect(registeredDomEventNames(liveList)).toContain('click');
            expect(sharedStore.toJSON().listeners.load.some(l => l.scope?.id === liveZone.id)).toBe(false);

            // Owner destroy on a shared store MUST ALSO unsubscribe the zone's store load listener
            expect(sharedStore.toJSON().listeners.load.some(l => l.scope?.id === dyingZone.id)).toBe(true);

            dyingList.destroy();

            expect(dyingZone.isDestroyed).toBe(true);
            expect(sharedStore.isDestroyed).toBeFalsy();
            expect(sharedStore.toJSON().listeners.load.some(l => l.scope?.id === dyingZone.id)).toBe(false);

            // Reloading the surviving shared store throws nothing
            sharedStore.data = [{id: 'b', name: 'Beta'}];
            expect(sharedStore.getCount()).toBe(1)
        } finally {
            !liveList.isDestroyed && liveList.destroy();
            !dyingList.isDestroyed && dyingList.destroy();
            !sharedStore.isDestroyed && sharedStore.destroy()
        }
    });

    test('container.Base#afterSetDragResortable guards pre-settle toggle-off and toggles/re-enables item classes cleanly', async () => {
        // 1. Pre-settle toggle-off (both lazy module load and pre-imported sortZoneConfig.module)
        const lazyContainer = Neo.create(Container, {
            appName,
            dragResortable: true,
            items         : [{ntype: 'component', text: 'L1'}]
        });
        const eagerContainer = Neo.create(Container, {
            appName,
            dragResortable: true,
            sortZoneConfig: {module: ContainerSortZone},
            items         : [{ntype: 'component', text: 'E1'}]
        });

        // 2. Runtime toggle off -> insert while off -> toggle back on
        const liveContainer = Neo.create(Container, {
            appName,
            dragResortable: true,
            items         : [
                {ntype: 'component', text: 'A'},
                {ntype: 'component', text: 'B'}
            ]
        });

        try {
            lazyContainer.dragResortable  = false;
            eagerContainer.dragResortable = false;

            await flushLazyImports();

            expect(lazyContainer.sortZone).toBeNull();
            expect(eagerContainer.sortZone).toBeNull();

            const firstZone = liveContainer.sortZone;

            expect(firstZone).toBeTruthy();
            expect(liveContainer.items[0].wrapperCls).toContain('neo-draggable');
            expect(liveContainer.items[1].wrapperCls).toContain('neo-draggable');

            // Toggle off: existing items lose neo-draggable
            liveContainer.dragResortable = false;

            expect(liveContainer.items[0].wrapperCls).not.toContain('neo-draggable');
            expect(liveContainer.items[1].wrapperCls).not.toContain('neo-draggable');

            // Inserting while disabled must not mark the new item draggable
            const inserted = liveContainer.add({ntype: 'component', text: 'C'}, true);

            liveContainer.fire('insert', {index: 2, item: inserted});
            liveContainer.fire('itemsCreated', {id: liveContainer.id, items: liveContainer.items});

            expect(inserted.wrapperCls).not.toContain('neo-draggable');

            // Toggling back on restores neo-draggable on all items without duplicating sortZone
            liveContainer.dragResortable = true;
            await flushLazyImports();

            expect(liveContainer.sortZone).toBe(firstZone);
            expect(liveContainer.items[0].wrapperCls).toContain('neo-draggable');
            expect(liveContainer.items[1].wrapperCls).toContain('neo-draggable');
            expect(inserted.wrapperCls).toContain('neo-draggable')
        } finally {
            lazyContainer.destroy();
            eagerContainer.destroy();
            liveContainer.destroy()
        }
    });

    test('component.Base#afterSetDroppable destroys dropZone on disable, detaches listeners, and recreates cleanly on re-enable', async () => {
        const dropEvents = [],
              target     = Neo.create(Component, {
                  appName,
                  droppable: true,
                  listeners: {
                      drop: data => dropEvents.push(data)
                  }
              });

        try {
            await flushLazyImports();

            const firstDropZone = target.dropZone;

            expect(firstDropZone).toBeTruthy();
            expect(domListenerNames(target)).toEqual(expect.arrayContaining(['drop', 'drop:enter', 'drop:leave']));

            // Disable droppable: zone destroyed, nulled, zero drop listeners left
            target.droppable = false;

            expect(firstDropZone.isDestroyed).toBe(true);
            expect(target.dropZone).toBeNull();
            expect(domListenerNames(target)).toEqual([]);
            expect(registeredDomEventNames(target)).toEqual([]);

            // Guarded fireOwnerEvent does not fire when disabled/destroyed
            firstDropZone.fireOwnerEvent('drop', {dragZoneId: 'nonexistent'});
            expect(dropEvents).toEqual([]);

            // Re-enable droppable: recreates fresh DropZone cleanly with exact 3 listeners
            target.droppable = true;
            await flushLazyImports();

            const secondDropZone = target.dropZone;

            expect(secondDropZone).toBeTruthy();
            expect(secondDropZone).not.toBe(firstDropZone);
            expect(domListenerNames(target).sort()).toEqual(['drop', 'drop:enter', 'drop:leave']);

            secondDropZone.onDrop({dragZoneId: 'nonexistent'});
            expect(dropEvents).toHaveLength(1)
        } finally {
            target.destroy()
        }
    });

    test('list.DragZone#onStoreLoad respects disabled draggable state after runtime toggle-off', async () => {
        const list = Neo.create(List, {
            appName,
            draggable: true,
            store    : {
                model: {
                    fields: [
                        {name: 'id',   type: 'String'},
                        {name: 'name', type: 'String'}
                    ]
                },
                data: [
                    {id: 'a', name: 'Alpha'},
                    {id: 'b', name: 'Beta'}
                ]
            }
        });

        try {
            await flushLazyImports();

            const firstZone = list.dragZone;

            expect(firstZone).toBeTruthy();
            expect(list.vdom.cn.every(node => node.cls.includes('neo-draggable'))).toBe(true);

            // Disable draggable and reload store
            list.draggable = false;
            expect(list.vdom.cn.every(node => !node.cls.includes('neo-draggable'))).toBe(true);

            list.store.data = [
                {id: 'c', name: 'Gamma'},
                {id: 'd', name: 'Delta'}
            ];

            expect(list.vdom.cn).toHaveLength(2);
            expect(list.vdom.cn.every(node => !node.cls.includes('neo-draggable'))).toBe(true);

            // Re-enable draggable: restores neo-draggable without duplicating dragZone
            list.draggable = true;
            await flushLazyImports();

            expect(list.dragZone).toBe(firstZone);
            expect(list.vdom.cn.every(node => node.cls.includes('neo-draggable'))).toBe(true)
        } finally {
            list.destroy()
        }
    });

    test('tree.List runtime toggles for draggable and dragResortable update neo-draggable cleanly without duplicating zones', async () => {
        const createTreeData = () => ([
            {id: 'f1', name: 'Folder 1', isLeaf: false, collapsed: false, parentId: null},
            {id: 'c1', name: 'Child 1',  isLeaf: true,  collapsed: true,  parentId: 'f1'}
        ]);

        const createStoreConfig = () => ({
            model: {
                fields: [
                    {name: 'collapsed', type: 'Boolean', defaultValue: true},
                    {name: 'id',        type: 'String'},
                    {name: 'isLeaf',    type: 'Boolean', defaultValue: true},
                    {name: 'name',      type: 'String'},
                    {name: 'parentId',  type: 'String',  defaultValue: null}
                ]
            },
            data: createTreeData()
        });

        const treeDrag = Neo.create(TreeList, {
            appName,
            draggable                 : true,
            showCollapseExpandAllIcons: false,
            store                     : createStoreConfig()
        });
        const treeSort = Neo.create(TreeList, {
            appName,
            dragResortable            : true,
            showCollapseExpandAllIcons: false,
            store                     : createStoreConfig()
        });

        try {
            await flushLazyImports();

            const dragZone = treeDrag.dragZone,
                  sortZone = treeSort.sortZone;

            expect(dragZone).toBeTruthy();
            expect(sortZone).toBeTruthy();

            expect(treeDrag.getVdomChild(treeDrag.getItemId('f1')).cls).toContain('neo-draggable');
            expect(treeDrag.getVdomChild(treeDrag.getItemId('c1')).cls).toContain('neo-draggable');
            expect(treeSort.getVdomChild(treeSort.getItemId('f1')).cls).toContain('neo-draggable');
            expect(treeSort.getVdomChild(treeSort.getItemId('c1')).cls).toContain('neo-draggable');

            // Toggle off both trees
            treeDrag.draggable      = false;
            treeSort.dragResortable = false;

            expect(treeDrag.getVdomChild(treeDrag.getItemId('f1')).cls).not.toContain('neo-draggable');
            expect(treeDrag.getVdomChild(treeDrag.getItemId('c1')).cls).not.toContain('neo-draggable');
            expect(treeSort.getVdomChild(treeSort.getItemId('f1')).cls).not.toContain('neo-draggable');
            expect(treeSort.getVdomChild(treeSort.getItemId('c1')).cls).not.toContain('neo-draggable');

            // Reload stores while disabled: neo-draggable stays off
            treeDrag.store.data = createTreeData();
            treeSort.store.data = createTreeData();

            expect(treeDrag.getVdomChild(treeDrag.getItemId('c1')).cls).not.toContain('neo-draggable');
            expect(treeSort.getVdomChild(treeSort.getItemId('c1')).cls).not.toContain('neo-draggable');

            // Toggle back on: restores neo-draggable without duplicating zones
            treeDrag.draggable      = true;
            treeSort.dragResortable = true;
            await flushLazyImports();

            expect(treeDrag.dragZone).toBe(dragZone);
            expect(treeSort.sortZone).toBe(sortZone);
            expect(treeDrag.getVdomChild(treeDrag.getItemId('f1')).cls).toContain('neo-draggable');
            expect(treeDrag.getVdomChild(treeDrag.getItemId('c1')).cls).toContain('neo-draggable');
            expect(treeSort.getVdomChild(treeSort.getItemId('f1')).cls).toContain('neo-draggable');
            expect(treeSort.getVdomChild(treeSort.getItemId('c1')).cls).toContain('neo-draggable')
        } finally {
            treeDrag.destroy();
            treeSort.destroy()
        }
    });

    test('tree.DragZone#afterSetLeafNodesOnly resolves custom keyProperty and skips unrendered folders without throwing', async () => {
        const tree = Neo.create(TreeList, {
            appName,
            draggable                 : true,
            showCollapseExpandAllIcons: false,
            store                     : {
                keyProperty: 'nodeId',
                model      : {
                    keyProperty: 'nodeId',
                    fields     : [
                        {name: 'collapsed', type: 'Boolean', defaultValue: true},
                        {name: 'isLeaf',    type: 'Boolean', defaultValue: true},
                        {name: 'name',      type: 'String'},
                        {name: 'nodeId',    type: 'String'},
                        {name: 'parentId',  type: 'String',  defaultValue: null}
                    ]
                },
                data: [
                    {nodeId: 'f1',     name: 'Root Folder',    isLeaf: false, collapsed: false, parentId: null},
                    {nodeId: 'c1',     name: 'Root Child',     isLeaf: true,  collapsed: true,  parentId: 'f1'},
                    // Unrendered folder (orphan parentId never walked by createItemLevel(null, ...))
                    {nodeId: 'orphan', name: 'Detached Folder', isLeaf: false, collapsed: true, parentId: 'missing-parent'}
                ]
            }
        });

        try {
            await flushLazyImports();

            const {dragZone} = tree;

            expect(dragZone).toBeTruthy();
            expect(tree.getVdomChild(tree.getItemId('f1')).cls).toContain('neo-draggable');
            expect(tree.getVdomChild(tree.getItemId('c1')).cls).toContain('neo-draggable');
            expect(tree.getVdomChild(tree.getItemId('orphan'))).toBeUndefined();

            // Dynamic toggle to leafNodesOnly=true uses keyProperty and skips unrendered 'orphan' without throwing
            expect(() => {dragZone.leafNodesOnly = true}).not.toThrow();

            expect(tree.getVdomChild(tree.getItemId('f1')).cls).not.toContain('neo-draggable');
            expect(tree.getVdomChild(tree.getItemId('c1')).cls).toContain('neo-draggable');

            // Dynamic toggle back to leafNodesOnly=false restores folder neo-draggable
            expect(() => {dragZone.leafNodesOnly = false}).not.toThrow();

            expect(tree.getVdomChild(tree.getItemId('f1')).cls).toContain('neo-draggable');
            expect(tree.getVdomChild(tree.getItemId('c1')).cls).toContain('neo-draggable');

            // Toggling leafNodesOnly=false while draggable is disabled must NOT re-add neo-draggable
            dragZone.leafNodesOnly = true;
            tree.draggable         = false;
            dragZone.leafNodesOnly = false;

            expect(tree.getVdomChild(tree.getItemId('f1')).cls).not.toContain('neo-draggable');
            expect(tree.getVdomChild(tree.getItemId('c1')).cls).not.toContain('neo-draggable')
        } finally {
            tree.destroy()
        }
    })
});
