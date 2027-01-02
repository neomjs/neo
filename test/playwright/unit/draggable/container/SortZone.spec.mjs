import {setup} from '../../../setup.mjs';

const appName = 'SortZoneTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../../src/manager/Instance.mjs';
import VdomHelper         from '../../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import Component          from '../../../../../src/component/Base.mjs';
import Container          from '../../../../../src/container/Base.mjs';
import DragProxyContainer from '../../../../../src/draggable/DragProxyContainer.mjs';
import DashboardSortZone  from '../../../../../src/draggable/dashboard/SortZone.mjs';
import SortZone           from '../../../../../src/draggable/container/SortZone.mjs';
import TabHeaderSortZone  from '../../../../../src/draggable/tab/header/toolbar/SortZone.mjs';
import Rectangle          from '../../../../../src/util/Rectangle.mjs';

const savedDocument  = globalThis.document, savedWindow = globalThis.window,
      savedDomAccess = Neo.main.DomAccess, savedDomEvents = Neo.main.DomEvents, savedDragDrop = Neo.main.addon.DragDrop;
globalThis.document = Object.assign(new EventTarget(), {body: {}, documentElement: {}});
globalThis.window = new EventTarget();
delete Neo.main.DomAccess;
if (savedDomEvents?.className !== 'Neo.main.DomEvents') delete Neo.main.DomEvents;
delete Neo.main.addon.DragDrop;
const {default: MainDragDrop}  = await import('../../../../../src/main/addon/DragDrop.mjs'),
      {default: MainDomAccess} = await import('../../../../../src/main/DomAccess.mjs');
Neo.main.DomAccess = savedDomAccess;
Neo.main.DomEvents = savedDomEvents;
Neo.main.addon.DragDrop = savedDragDrop;
if (savedDocument === undefined) delete globalThis.document; else globalThis.document = savedDocument;
if (savedWindow === undefined) delete globalThis.window; else globalThis.window = savedWindow;

/**
 * @summary A live proxy restores in owner order, including rendered siblings excluded from sorting.
 * Local drags use the actual renderer, proxy constructor and start/end queue; only native geometry and delta transport are stubbed.
 */
test.describe('SortZone live proxy owner slots (#20861)', () => {
    const testApp = Neo.appsByName[appName][0];
    let owner, zone, detached, deltas, commits, events, prior;

    const restore = (object, key, descriptor) => {
        if (descriptor) Object.defineProperty(object, key, descriptor);
        else delete object[key]
    };

    const settle = () => Promise.all([
        owner.promiseUpdate(), ...owner.items.map(item => item.promiseUpdate()), zone?.dragPlaceholder?.promiseUpdate()
    ]);

    const createOwner = async (excludeFirst=false, {render=true}={}) => {
        owner = Neo.create(Container, {
            appName, layout: {ntype: 'hbox'}, dragResortable: true,
            style: {height: '100px', width: '300px', minWidth: '300px', position: 'relative'},
            items: ['live-slot-A', 'live-slot-B', 'live-slot-C'].map((id, index) => ({
                ntype: 'component', id, cls: excludeFirst && index === 0 ? [] : ['sortable'], wrapperStyle: {visibility: null}
            })),
            sortZoneConfig: {
                module         : SortZone, dragHandleSelector: '.sortable',
                getPinnedItems : ownerItems => ownerItems,
                dragProxyConfig: {module: DragProxyContainer},
                timeout        : () => Promise.resolve()
            }
        });
        if (render) {
            await owner.initVnode(true);
            expect(owner.mounted).toBe(true);
            expect(owner.vnodeInitialized).toBe(true)
        }
        await expect.poll(() => owner.sortZone).toBeTruthy();
        zone = owner.sortZone;
        const moveTo = owner.moveTo.bind(owner);
        owner.moveTo = (from, to) => {commits.push({from, to}); return moveTo(from, to)};
        zone.on('dragStart', () => events.push('start'));
        zone.on('dragEnd', () => events.push('end'))
    };

    const start = async (excludeFirst=false) => {
        await createOwner(excludeFirst);
        const items = [...owner.items], dragged = items[2];

        await zone.startDrag({clientX: 250, clientY: 50, targetPath: [], path: [
            {id: dragged.id, cls: ['sortable'], rect: new Rectangle(200, 0, 100, 100)},
            {id: owner.id, cls: [], rect: new Rectangle(0, 0, 300, 100)}
        ]});
        await settle();

        const placeholderId = zone.dragPlaceholder.id;
        expect(zone.dragProxy).toBeInstanceOf(DragProxyContainer);
        expect(zone.dragComponent).toBe(dragged);
        expect(zone.sortableItems[zone.startIndex]).toBe(zone.dragPlaceholder);
        expect(zone.pinnedItems[2]).toBe(zone.dragPlaceholder);
        expect(deltas).toContainEqual({action: 'insertNode', id: placeholderId, index: 2, parentId: owner.id});
        expect(deltas).toContainEqual({action: 'moveNode', id: dragged.id, index: 0, parentId: zone.dragProxy.id});
        deltas.length = 0;

        return {dragged, items, placeholderId}
    };

    const expectCleanup = placeholderId => {
        expect(zone.currentIndex).toBe(-1);
        expect(zone.itemRects).toBeNull();
        expect(zone.dragProxy).toBeNull();
        expect(zone.dragPlaceholder).toBeNull();
        expect(deltas.filter(delta => delta.action === 'removeNode' && delta.id === placeholderId)).toHaveLength(1)
    };

    test.beforeEach(() => {
        deltas = []; commits = []; events = [];
        const app = testApp;
        prior = {
            apps       : Object.getOwnPropertyDescriptor(Neo, 'apps'),
            appsByName : Object.getOwnPropertyDescriptor(Neo, 'appsByName'),
            applyDeltas: Object.getOwnPropertyDescriptor(Neo, 'applyDeltas'),
            updateBatch: Object.getOwnPropertyDescriptor(VdomHelper, 'updateBatch'),
            getDomRect : Object.getOwnPropertyDescriptor(Container.prototype, 'getDomRect'),
            addon      : Object.getOwnPropertyDescriptor(Neo.main.addon, 'DragDrop'),
            config     : Object.fromEntries(['allowVdomUpdatesInTests', 'useDomApiRenderer', 'useVdomWorker', 'windowId']
                .map(key => [key, Object.getOwnPropertyDescriptor(Neo.config, key)])),
            app, appDescriptors: Object.getOwnPropertyDescriptors(app)
        };
        Neo.apps = {...Neo.apps, 1: app};
        Neo.appsByName = {...Neo.appsByName, [appName]: [app]};
        Object.assign(Neo.config, {allowVdomUpdatesInTests: true, useDomApiRenderer: true, useVdomWorker: false, windowId: 1});
        const updateBatch = VdomHelper.updateBatch;
        // Explicit Main boundary; App-worker metadata transport has its own native acceptance.
        VdomHelper.updateBatch = function(data) {
            const response   = updateBatch.call(this, data);
            const getElement = MainDomAccess.getElement;
            MainDomAccess.getElement = () => null;
            try {
                MainDragDrop.prototype.onDeltaUpdate(response)
            } finally {
                MainDomAccess.getElement = getElement
            }
            return response
        };
        Neo.applyDeltas = async (windowId, batch) => {
            deltas.push(...(Array.isArray(batch) ? batch : [batch])
                .map(({action, id, index, parentId, vnode}) => ({action, id: id || vnode?.id, index, parentId})))
        };
        Neo.main.addon.DragDrop = {
            registerZone       : async () => {}, unregisterZone: async () => {},
            setConfigs         : async () => ({boundaryContainerRect: {left: 0, top: 0, right: 300, bottom: 100}}),
            setDragProxyElement: async () => {}
        };
        Container.prototype.getDomRect = ids => Promise.resolve(ids.map(id => id === owner.id
            ? new Rectangle(0, 0, 300, 100)
            : new Rectangle(owner.items.findIndex(item => item.id === id) * 100, 0, 100, 100)))
    });

    test.afterEach(async () => {
        try {
            if (owner?.mounted && owner.vnodeInitialized && Neo.config.allowVdomUpdatesInTests) await settle()
        } finally {
            zone?.destroy();
            owner?.destroy();
            detached?.destroy();
            owner = zone = detached = null;
            restore(Neo, 'applyDeltas', prior.applyDeltas);
            restore(VdomHelper, 'updateBatch', prior.updateBatch);
            restore(Container.prototype, 'getDomRect', prior.getDomRect);
            restore(Neo.main.addon, 'DragDrop', prior.addon);
            Object.entries(prior.config).forEach(([key, descriptor]) => restore(Neo.config, key, descriptor));
            Reflect.ownKeys(prior.app).forEach(key => {
                if (!Object.hasOwn(prior.appDescriptors, key)) delete prior.app[key]
            });
            Object.defineProperties(prior.app, prior.appDescriptors);
            restore(Neo, 'apps', prior.apps);
            restore(Neo, 'appsByName', prior.appsByName)
        }
    });

    for (const excluded of [false, true]) for (const cancelled of [false, true]) {
        test(`${excluded ? 'excluded predecessor' : 'all sortable control'}: ${cancelled ? 'Escape' : 'same-slot release'} restores the owner slot`, async () => {
            const {dragged, items, placeholderId} = await start(excluded);

            if (cancelled) await zone.onDragCancel({key: 'Escape'});
            else await zone.onDragEnd({});

            expectCleanup(placeholderId);
            expect(commits).toEqual([]);
            expect(events).toEqual(['start', 'end']);
            items.forEach((item, index) => expect(owner.items[index]).toBe(item));
            expect(deltas.filter(delta => delta.action === 'moveNode')).toEqual([
                {action: 'moveNode', id: dragged.id, index: 2, parentId: owner.id}
            ])
        })
    }

    test('a committed live reorder restores the old owner slot before committing once', async () => {
        const {dragged, items, placeholderId} = await start(true);
        await zone.onDragMove({clientX: 100, clientY: 50});
        expect(zone.currentIndex).toBe(0);
        await settle();
        deltas.length = 0;
        await zone.onDragEnd({});
        await owner.promiseUpdate();

        expectCleanup(placeholderId);
        expect(commits).toEqual([{from: 2, to: 1}]);
        expect(owner.items).toEqual([items[0], items[2], items[1]]);
        expect(deltas.filter(delta => delta.action === 'moveNode')).toEqual([
            {action: 'moveNode', id: dragged.id, index: 2, parentId: owner.id},
            {action: 'moveNode', id: dragged.id, index: 1, parentId: owner.id}
        ])
    });

    test('cancellation removes its placeholder without restoring a component that left the owner', async () => {
        const {dragged, items, placeholderId} = await start(true);
        detached = owner.remove(dragged, false);
        await zone.onDragCancel({key: 'Escape'});

        expectCleanup(placeholderId);
        expect(commits).toEqual([]);
        expect(events).toEqual(['start', 'end']);
        expect(owner.items).toEqual(items.slice(0, 2));
        expect(deltas.some(delta => delta.action === 'moveNode' && delta.id === dragged.id)).toBe(false)
    });

    test('the remote-owned placeholder keeps its owner slot and is still cleaned up', async () => {
        // This control owns the existing remote-placeholder semantics, not remote rendering.
        Neo.config.allowVdomUpdatesInTests = false;
        await createOwner(false, {render: false});
        const items = [...owner.items], placeholder = Neo.create(Component, {appName});
        owner.add(placeholder);
        const placeholderId = placeholder.id;

        zone.dragPlaceholder = placeholder;
        zone.dragProxy = Neo.create(DragProxyContainer, {appName, mounted: true});
        zone.isRemoteDragging = true;
        // The dashboard's real remote setup sorts the owner-held placeholder, not the visiting proxy child.
        await DashboardSortZone.prototype.setupDragState.call(zone, placeholder);
        expect(zone.dragComponent).toBe(placeholder);
        expect(owner.items[3]).toBe(placeholder);
        await zone.onDragEnd({});

        expectCleanup(placeholderId);
        expect(commits).toEqual([]);
        expect(events).toEqual(['end']);
        expect(placeholder.isDestroyed).toBe(true);
        expect(owner.items.filter(item => !item.isDestroyed)).toEqual(items);
        expect(deltas.filter(delta => delta.action === 'moveNode')).toEqual([
            {action: 'moveNode', id: placeholderId, index: 3, parentId: owner.id}
        ])
    })
});

/**
 * @summary Handle membership keeps the owning item sortable without making its body a native
 * gesture target. Creation and insertion share the same marker contract.
 */
test.describe('SortZone native handle markers', () => {
    test('a descendant handle keeps its marker while the owner body remains unmarked', async () => {
        const item = id => ({ntype: 'component', id, vdom: {cn: [
            {tag: 'div', cls: ['neo-draggable', 'pane-handle'], text: 'Handle'},
            {tag: 'div', text: 'Selectable body'}
        ]}});
        const owner = Neo.create(Container, {
            appName, dragResortable: true,
            sortZoneConfig: {module: SortZone, dragHandleSelector: '.pane-handle'},
            items         : [item('handle-first')]
        });

        try {
            await expect.poll(() => owner.sortZone).toBeTruthy();
            const zone = owner.sortZone, first = owner.items[0];

            expect(zone.getDraggableItems()).toEqual([first]);
            expect(first.wrapperCls).not.toContain('neo-draggable');
            expect(first.vdom.cn[0].cls).toContain('neo-draggable');

            const inserted = Promise.withResolvers();
            owner.on('insert', () => inserted.resolve(), owner, {once: true});
            const second = owner.add(item('handle-second'));
            await inserted.promise;
            expect(zone.getDraggableItems()).toEqual([first, second]);
            expect(second.wrapperCls).not.toContain('neo-draggable');

            zone.dragHandleSelector = null;
            zone.adjustItemCls(true);
            expect(first.wrapperCls).toContain('neo-draggable');
            zone.dragHandleSelector = '.pane-handle';
            zone.adjustItemCls(true);
            expect(first.wrapperCls, 'retire an outer marker from the earlier whole-item mode').not.toContain('neo-draggable');
            zone.adjustItemCls(false);
            expect(first.vdom.cn[0].cls, 'the consumer still owns its header marker').toContain('neo-draggable')
        } finally {
            owner.destroy()
        }
    });

    for (const selector of [null, '.neo-draggable', '.neo-tab-header-button']) {
        test(`whole-item or root handle ${selector} retains its automatic wrapper marker`, async () => {
            const owner = Neo.create(Container, {
                appName, dragResortable: true,
                sortZoneConfig: {module: SortZone, dragHandleSelector: selector},
                items         : [{ntype: 'component', cls: selector ? [selector.slice(1)] : []}]
            });

            try {
                await expect.poll(() => owner.sortZone).toBeTruthy();
                expect(owner.sortZone.getDraggableItems()).toEqual(owner.items);
                expect(owner.items[0].wrapperCls).toContain('neo-draggable')
            } finally {
                owner.destroy()
            }
        })
    }
});

/**
 * @summary Tests for Neo.draggable.container.SortZone
 */
test.describe('Neo.draggable.container.SortZone', () => {
    let container, sortZone;

    const
        realApplyDeltas = Neo.applyDeltas,
        realGetDomRect  = Container.prototype.getDomRect;

    test.beforeEach(() => {
        // Mock Neo.main.addon.DragDrop
        Neo.ns('Neo.main.addon.DragDrop', true);
        Neo.main.addon.DragDrop = {
            setConfigs         : () => Promise.resolve({boundaryContainerRect: {}}),
            setDragProxyElement: () => Promise.resolve()
        };

        // Mock Neo.applyDeltas
        Neo.applyDeltas = () => Promise.resolve();

        // Mock the critical methods that usually depend on DOM interactions
        // We only want to test the logic of index calculations and moveTo calls
        Container.prototype.getDomRect = (ids) => {
            // Return a dummy rect for each requested ID (owner + items)
            return Promise.resolve(ids.map(() => ({
                x    : 0, y: 0, width: 100, height: 100, top: 0, left: 0, right: 100, bottom: 100,
                clone: () => ({x: 0, y: 0, width: 100, height: 100})
            })));
        };

        // Create a Mock Container
        container = Neo.create(Container, {
            appName,
            items: [
                {id: 'btnA', ntype: 'component', cls: ['neo-draggable']}, // Sortable
                {id: 'btnB', ntype: 'component', cls: ['neo-draggable']}, // Sortable
                {id: 'sep1', ntype: 'component'},                         // Non-sortable
                {id: 'btnC', ntype: 'component'},                         // Non-sortable
                {id: 'btnD', ntype: 'component', cls: ['neo-draggable']}  // Sortable
            ],
            dragResortable: true,
            sortZoneConfig: {
                module: SortZone, // Pass module directly
                // We use a selector to identify sortable items, mimicking the real usage
                dragHandleSelector: '.neo-draggable',
                timeout           : () => Promise.resolve()
            }
        });

        // Get the automatically created sortZone
        // Since it's async, we might need to wait or access it differently if it's not ready immediately.
        // But for unit tests running in Node/Playwright, promises resolve on next tick usually.
        // We will wait for a tick.
    });

    test.afterEach(() => {
        sortZone?.destroy();
        container?.destroy();

        // The prototype patch leaks exactly as far as the namespace one does: Playwright reuses the
        // worker, so a later spec's real getDomRect would stay replaced by this file's dummy rects.
        Neo.applyDeltas               = realApplyDeltas;
        Container.prototype.getDomRect = realGetDomRect;
    });

    test('Initializes correctly with mixed content', async () => {
        // Wait for sortZone to be created (async import/create)
        await new Promise(resolve => setTimeout(resolve, 10));
        sortZone = container.sortZone;
        expect(sortZone).toBeDefined();

        // Simulate drag start to populate internal state
        const data = {
            path: [{id: 'btnA', cls: ['neo-draggable'], rect: {left: 0, top: 0, width: 100, height: 100}}]
        };

        await sortZone.onDragStart(data);

        // Check if sortableItems are correctly filtered
        expect(sortZone.sortableItems.length).toBe(3);
        expect(sortZone.sortableItems[0].id).toBe('btnA');
        expect(sortZone.sortableItems[1].id).toBe('btnB');
        expect(sortZone.sortableItems[2].id).toBe('btnD');
    });

    test('a popup proxy carries only its own gesture, including a direct successor dragStart', async () => {
        await expect.poll(() => container.sortZone).toBeTruthy();
        sortZone = container.sortZone;
        sortZone.enableProxyToPopup = true;
        const event = {clientX: 20, clientY: 10, path: [{id: 'btnA', cls: ['neo-draggable'],
            rect: {left: 0, top: 0, x: 0, y: 0, width: 100, height: 100}}], targetPath: []};
        await sortZone.onDragStart({...event, gestureId: 71});
        expect(sortZone.dragProxy.boundaryGestureId).toBe(71);
        await sortZone.onDragEnd({});
        expect(sortZone.getDragProxyConfig()).not.toHaveProperty('boundaryGestureId');

        // A stack-handle successor starts directly, without rebuilding the reusable proxy config.
        sortZone.dragElement = container.items[0].vdom;
        await sortZone.dragStart({...event, gestureId: 72});
        expect(sortZone.dragProxy.boundaryGestureId).toBe(72);
        expect(sortZone.getDragProxyConfig()).not.toHaveProperty('boundaryGestureId');
        sortZone.dragEnd({})
    });

    test('excludes unrendered overflow-withheld items from sortableItems while preserving getDraggableItems membership', async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        sortZone = container.sortZone;

        const [btnA, btnB, , , btnD] = container.items;

        // Simulate tab-overflow withholding btnD from the DOM (hidden: true, vdom.removeDom: true)
        btnD.hidden         = true;
        btnD.vdom.removeDom = true;

        let measuredIds = [];
        Container.prototype.getDomRect = ids => {
            measuredIds = ids;
            return Promise.resolve(ids.map((id, idx) => new Rectangle(
                idx === 0 ? 400 : 400 + (idx - 1) * 110,
                120,
                idx === 0 ? 300 : 100,
                32
            )))
        };

        sortZone.adjustItemRectsToParent = true;

        expect(sortZone.getDraggableItems().map(item => item.id), 'draggable membership keeps withheld items for class marking').toEqual([
            'btnA', 'btnB', 'btnD'
        ]);
        expect(sortZone.getSortableItems().map(item => item.id), 'active sort snapshot admits only rendered items').toEqual([
            'btnA', 'btnB'
        ]);

        await sortZone.onDragStart({
            path: [{id: 'btnB', cls: ['neo-draggable'], rect: {left: 510, top: 120, width: 100, height: 32}}]
        });

        expect(measuredIds, 'unmounted overflow items are never queried via getDomRect').toEqual([
            container.id, 'btnA', 'btnB'
        ]);
        expect(sortZone.sortableItems.map(item => item.id)).toEqual(['btnA', 'btnB']);
        expect(sortZone.startIndex).toBe(1);
        expect(btnD.wrapperStyle?.position, 'withheld item receives no absolute drag wrapperStyle').toBeUndefined()
    });

    test('Correctly moves item from end to start (skipping non-sortables)', async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        sortZone = container.sortZone;

        // Drag BtnD (index 4 in owner, index 2 in sortable)
        const data = {
            path: [{id: 'btnD', cls: ['neo-draggable'], rect: {left: 0, top: 0, width: 100, height: 100}}]
        };

        await sortZone.onDragStart(data);

        expect(sortZone.startIndex).toBe(2); // Index in sortableItems
        expect(sortZone.currentIndex).toBe(2);

        // Simulate moving to index 0 (BtnA's position)
        sortZone.currentIndex = 0;

        // Trigger drag end logic (we call the logic block directly or simulate onDragEnd)
        // Since we mocked onDragEnd's super call (dragEnd), we can rely on the side effects of onDragEnd
        await sortZone.onDragEnd({});

        // owner.moveTo should have been called.
        // BtnD was at index 4. BtnA was at index 0.
        // We expect: [BtnD, BtnA, BtnB, Sep, BtnC]
        // This means index 4 moved to index 0.

        expect(container.items[0].id).toBe('btnD');
        expect(container.items[1].id).toBe('btnA');
        expect(container.items[2].id).toBe('btnB');
        expect(container.items[3].id).toBe('sep1');
        expect(container.items[4].id).toBe('btnC');
    });

    test('Correctly moves item from start to end (skipping non-sortables)', async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        sortZone = container.sortZone;

        // Drag BtnA (index 0 in owner, index 0 in sortable)
        const data = {
            path: [{id: 'btnA', cls: ['neo-draggable'], rect: {left: 0, top: 0, width: 100, height: 100}}]
        };

        await sortZone.onDragStart(data);

        expect(sortZone.startIndex).toBe(0);

        // Simulate moving to index 2 (BtnD's position)
        sortZone.currentIndex = 2;

        await sortZone.onDragEnd({});

        // BtnA was at 0. BtnD was at 4.
        // Move 0 to 4.
        // Expected: [BtnB, Sep, BtnC, BtnD, BtnA]

        expect(container.items[0].id).toBe('btnB');
        expect(container.items[1].id).toBe('sep1');
        expect(container.items[2].id).toBe('btnC');
        expect(container.items[3].id).toBe('btnD');
        expect(container.items[4].id).toBe('btnA');
    });

    test('drag:cancel restores the captured index and commits no reorder', async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        sortZone = container.sortZone;

        await sortZone.onDragStart({
            path: [{id: 'btnA', cls: ['neo-draggable'], rect: {left: 0, top: 0, width: 100, height: 100}}]
        });

        sortZone.currentIndex = 2;

        await sortZone.onDragCancel({key: 'Escape'});

        expect(container.items.map(item => item.id)).toEqual(['btnA', 'btnB', 'sep1', 'btnC', 'btnD']);
        expect(sortZone.currentIndex).toBe(-1);
        expect(sortZone.dragProxy).toBeNull()
    });

    test('a move during the next drag start waits for that gesture\'s boundary, and finds its rects in owner space (#20626)', async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        sortZone = container.sortZone;

        const start = {path: [{id: 'btnA', cls: ['neo-draggable'], rect: {left: 0, top: 0, width: 100, height: 100}}]};

        // The owner, then btnA, btnB and btnD side by side
        Container.prototype.getDomRect = ids => Promise.resolve(ids.map((id, i) => new Rectangle(i && (i - 1) * 100, 0, i ? 100 : 500, 100)));

        // A finished gesture: its boundary must not open the next one's move gate
        await sortZone.onDragStart(start);
        await sortZone.onDragEnd({});

        const configs = Promise.withResolvers();

        Neo.main.addon.DragDrop.setConfigs = () => configs.promise;
        sortZone.adjustProxyRectToParent   = (rect, parentRect) => {rect.x -= parentRect.x + 20};

        const starting = sortZone.onDragStart(start);

        await expect.poll(() => sortZone.itemRects).not.toBeNull();
        expect(sortZone.itemRects[1].x, 'published rects are already in owner space').toBe(80);

        // The offsets are still 0 and the main thread has not answered: a move this far down would switch btnA past btnB
        await sortZone.onDragMove({clientX: 50, clientY: 500});

        expect(sortZone.currentIndex).toBe(sortZone.startIndex);
        expect(container.items[0].wrapperStyle?.left ?? null, 'the item the proxy clones carries no position').toBeNull();

        configs.resolve({boundaryContainerRect: {bottom: 100, left: 0, right: 300, top: 0}});
        await starting;

        expect(sortZone.dragElementSnapshot.style?.left ?? null).toBeNull();
        expect(sortZone.sortableItems[1].wrapperStyle.left, 'the lift writes the converted rect').toBe('80px');

        await sortZone.onDragEnd({});
        expect(sortZone.boundaryContainerRect).toBeNull()
    });

    test('an overdrag step the zone refuses ends the auto-scroll loop instead of re-polling it', async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        sortZone = container.sortZone;

        await sortZone.onDragStart({
            path: [{id: 'btnB', cls: ['neo-draggable'], rect: {left: 100, top: 0, width: 100, height: 100}}]
        });

        const move  = sortZone.onDragMove.bind(sortZone);
        let   calls = 0, refused = 0;

        // A subclass boundary the drag may not cross, the way a grid header group refuses a swap out of its group
        sortZone.switchItems      = index1 => {refused++; sortZone.currentIndex = index1};
        sortZone.sortBoundaryRect = {left: 0, right: 300, top: 0, bottom: 100};
        sortZone.onDragMove       = data => {
            if (++calls > 10) throw new Error('the overdrag loop kept re-polling a refused step');
            return move(data)
        };

        // Pointer held beyond the start edge of the (vertical) zone: one refused step, then the loop must stop
        await sortZone.onDragMove({clientX: 50, clientY: -50});

        expect(refused, 'the move reached the overdrag step').toBe(1);
        expect(calls).toBe(1);
        expect(sortZone.isOverDragging).toBe(false)
    });

    /** @summary Holds only the chosen move continuation; ordinary drag starts and ends still run their production queue. */
    const prepareContinuation = async boundary => {
        await expect.poll(() => container.sortZone).toBeTruthy();
        sortZone = container.sortZone;
        container.layout.direction = 'column';
        const items = sortZone.getSortableItems(), pending = [], scrolls = [],
              defer = () => {
                  if (pending.length > 4) throw new Error('unexpected unbounded overdrag polling');
                  const flight = Promise.withResolvers();
                  pending.push(flight);
                  return flight.promise
              };
        Container.prototype.getDomRect = ids => Promise.resolve(ids.map(id => id === container.id
            ? new Rectangle(0, 0, 100, 300)
            : new Rectangle(0, items.findIndex(item => item.id === id) * 100, 100, 100)));
        Neo.main.addon.DragDrop.setConfigs = async () => ({boundaryContainerRect: {left: 0, top: 0, right: 100, bottom: 300}});
        container.scrollToIndex = index => {
            scrolls.push({index, dragged: sortZone.dragComponent.id, y: sortZone.lastInBoundY});
            return boundary === 'scroll' ? defer() : Promise.resolve()
        };
        sortZone.timeout = milliseconds => boundary === 'poll' && milliseconds === 30 && sortZone.isOverDragging
            ? defer() : Promise.resolve();
        return {
            items, pending, scrolls,
            start: index => sortZone.startDrag({clientX: 50, clientY: index * 100 + 50,
                path: [{id: items[index].id, cls: ['neo-draggable'], rect: new Rectangle(0, index * 100, 100, 100)}]}),
            snapshot: () => ({currentIndex: sortZone.currentIndex, dragged: sortZone.dragComponent.id,
                currentItem: container.items[sortZone.indexMap[sortZone.currentIndex]]?.id,
                indexMap   : {...sortZone.indexMap},
                rects      : sortZone.itemRects.map(({x, y, width, height}) => ({x, y, width, height})),
                styles     : items.map(item => ({id: item.id, style: {...item.wrapperStyle}}))})
        }
    };

    for (const boundary of ['scroll', 'poll']) for (const direction of ['start', 'end']) {
        test(`an old ${direction}-edge ${boundary} continuation cannot affect a later drag (#20849)`, async () => {
            const probe    = await prepareContinuation(boundary), moves = [],
                  oldIndex = direction === 'end' ? 0 : 2, newIndex = 2 - oldIndex,
                  oldData  = {clientX: 50, clientY: direction === 'end' ? 310 : -10},
                  newData  = {clientX: 50, clientY: direction === 'end' ? -10 : 310};
            try {
                await probe.start(oldIndex);
                const oldMove = sortZone.onDragMove(oldData);
                moves.push(oldMove);
                await expect.poll(() => probe.pending.length).toBe(1);
                expect(sortZone.isScrolling).toBe(boundary === 'scroll');

                await sortZone.onDragCancel({key: 'Escape'});
                expect(sortZone.itemRects).toBeNull();
                await probe.start(newIndex);
                expect(sortZone.dragComponent).toBe(probe.items[newIndex]);
                expect(sortZone.currentIndex).toBe(newIndex);

                // A new overdrag arms its own poll. The old poll must not borrow that gesture's flag or pointer.
                if (boundary === 'poll') {
                    moves.push(sortZone.onDragMove(newData));
                    await expect.poll(() => probe.pending.length).toBe(2)
                }
                const before = probe.snapshot(), scrollCount = probe.scrolls.length;
                probe.pending[0].resolve();
                await oldMove;

                expect.soft(probe.snapshot(), 'the old continuation must not switch or style the new gesture').toEqual(before);
                expect.soft(probe.scrolls, 'an old polling delay must not issue a scroll for the newer gesture').toHaveLength(scrollCount)
            } finally {
                if (sortZone.itemRects) await sortZone.onDragCancel({key: 'Escape'});
                probe.pending.forEach(flight => flight.resolve());
                await Promise.allSettled(moves)
            }
        });

        test(`the same drag continues its ${direction}-edge ${boundary} steps to the edge (#20849)`, async () => {
            const probe = await prepareContinuation(boundary), oldIndex = direction === 'end' ? 0 : 2;
            let moving;
            try {
                await probe.start(oldIndex);
                moving = sortZone.onDragMove({clientX: 50, clientY: direction === 'end' ? 310 : -10});
                for (let index = 0; index < (boundary === 'scroll' ? 2 : 1); index++) {
                    await expect.poll(() => probe.pending.length).toBe(index + 1);
                    probe.pending[index].resolve()
                }
                await moving;

                expect(probe.scrolls.map(({index}) => index)).toEqual(direction === 'end' ? [1, 2] : [1, 0]);
                expect(sortZone.currentIndex).toBe(2 - oldIndex);
                expect(probe.snapshot().currentItem).toBe(probe.items[oldIndex].id);
                expect(sortZone.isOverDragging).toBe(false)
            } finally {
                if (sortZone.itemRects) await sortZone.onDragCancel({key: 'Escape'});
                probe.pending.forEach(flight => flight.resolve());
                if (moving) await Promise.allSettled([moving])
            }
        })
    }

    for (const pollTiming of ['inside the end wait', 'after the end']) {
        test(`a normal release keeps its landing when an armed poll fires ${pollTiming} (#20856)`, async () => {
            const probe   = await prepareContinuation('poll'), commits = [],
                  endWait = Promise.withResolvers(), endWaitEntered = Promise.withResolvers();
            let moving, ending;

            try {
                await probe.start(0);
                moving = sortZone.onDragMove({clientX: 50, clientY: 310});
                await expect.poll(() => probe.pending.length).toBe(1);
                expect(sortZone.currentIndex).toBe(1);
                expect(sortZone.isOverDragging, 'release while another poll is armed, before the edge').toBe(true);

                const release = probe.snapshot(), timeout = sortZone.timeout,
                      moveTo  = sortZone.moveTo.bind(sortZone);
                sortZone.moveTo = (from, to) => {commits.push({from, to}); moveTo(from, to)};
                sortZone.timeout = milliseconds => {
                    if (milliseconds === 10) {
                        endWaitEntered.resolve();
                        return endWait.promise
                    }
                    // The end pipeline's final wait is not the move's already-held poll.
                    return milliseconds === 30 && sortZone.dragEndActive ? Promise.resolve() : timeout(milliseconds)
                };

                ending = sortZone.onDragEnd({});
                const armedAtRelease = sortZone.isOverDragging;
                await endWaitEntered.promise;
                expect(sortZone.itemRects, 'the end has not reset the snapshot yet').not.toBeNull();
                expect(commits).toEqual([]);

                if (pollTiming === 'inside the end wait') {
                    probe.pending[0].resolve();
                    await moving;
                    expect.soft(probe.snapshot(), 'the released poll cannot step, switch or style the release snapshot').toEqual(release);
                    expect.soft(probe.scrolls.map(({index}) => index), 'no owner scroll follows release').toEqual([1]);
                    expect.soft(armedAtRelease, 'normal release disarms polling synchronously').toBe(false)
                }

                endWait.resolve();
                await ending;
                expect.soft(commits, 'the actual owner reorder commits the release slot').toEqual([{from: 0, to: 1}]);
                expect.soft(container.items.map(item => item.id)).toEqual(['btnB', 'btnA', 'sep1', 'btnC', 'btnD']);

                probe.pending[0].resolve();
                await moving;
                expect(sortZone.itemRects).toBeNull();
                expect(probe.scrolls.map(({index}) => index)).toEqual([1]);
                expect(commits).toEqual([{from: 0, to: 1}])
            } finally {
                endWait.resolve();
                probe.pending.forEach(flight => flight.resolve());
                await Promise.allSettled([moving, ending].filter(Boolean));
                if (sortZone.itemRects) await sortZone.onDragCancel({key: 'Escape'})
            }
        })
    }

    test('a drag whose item owned focus hands it back at the terminal as a pointer focus, committed or cancelled; an item without focus gets none (#19281)', async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        sortZone = container.sortZone;

        const
            realFocus    = Neo.main.DomAccess.focus,
            calls        = [],
            [btnA, btnB] = container.items,
            start        = id => sortZone.onDragStart({path: [{id, cls: ['neo-draggable'], rect: {left: 0, top: 0, width: 100, height: 100}}]});

        Neo.main.DomAccess.focus = data => calls.push(data);

        try {
            btnA.containsFocus = true;
            await start('btnA');
            expect(sortZone.dragFocusOwner, 'the gesture took focus with the item').toBe(btnA);
            await sortZone.onDragEnd({});
            expect(calls).toEqual([{children: false, id: 'btnA', modality: 'pointer', preventScroll: true, windowId: btnA.windowId}]);
            expect(sortZone.dragFocusOwner).toBeNull();

            calls.length = 0;
            btnB.containsFocus = true;
            await start('btnB');
            await sortZone.onDragCancel({key: 'Escape'});
            expect(calls.map(call => call.id), 'a cancelled drag restores the same way').toEqual(['btnB']);

            calls.length = 0;
            btnA.containsFocus = false;
            btnB.containsFocus = false;
            await start('btnA');
            expect(sortZone.dragFocusOwner).toBeNull();
            await sortZone.onDragEnd({});
            expect(calls, 'an item that never had focus is not focused').toEqual([])
        } finally {
            Neo.main.DomAccess.focus = realFocus
        }
    });

    test('the focus restore waits until the re-shown item has rendered, however long its update takes', async () => {
        await expect.poll(() => container.sortZone).toBeTruthy();
        sortZone = container.sortZone;

        const
            realFocus = Neo.main.DomAccess.focus,
            events    = [],
            [btnA]    = container.items;

        let land, requested;
        const updateRequested = new Promise(resolve => {requested = resolve});

        Neo.main.DomAccess.focus = data => events.push(`focus ${data.id}`);

        try {
            btnA.containsFocus = true;
            await sortZone.onDragStart({path: [{id: 'btnA', cls: ['neo-draggable'], rect: {left: 0, top: 0, width: 100, height: 100}}]});

            // A loaded main thread: the re-show renders only when this arm lands it, long after the frame wait
            btnA.promiseUpdate = () => {
                requested();
                return new Promise(resolve => {land = () => {events.push('re-shown'); resolve()}})
            };

            const ended = sortZone.onDragEnd({});

            await Promise.race([ended, updateRequested]);
            expect(events, 'nothing is focused while the item is still hidden').toEqual([]);

            land();
            await ended;
            expect(events).toEqual(['re-shown', 'focus btnA'])
        } finally {
            Neo.main.DomAccess.focus = realFocus
        }
    });

    test('an item whose re-show fails to render gets no focus, and the drag still ends', async () => {
        await expect.poll(() => container.sortZone).toBeTruthy();
        sortZone = container.sortZone;

        const
            realFocus = Neo.main.DomAccess.focus,
            calls     = [],
            [btnA]    = container.items;

        Neo.main.DomAccess.focus = data => calls.push(data);

        try {
            btnA.containsFocus = true;
            await sortZone.onDragStart({path: [{id: 'btnA', cls: ['neo-draggable'], rect: {left: 0, top: 0, width: 100, height: 100}}]});
            btnA.promiseUpdate = () => Promise.reject(new Error('flight failed'));

            await sortZone.onDragEnd({});

            expect(calls).toEqual([]);
            expect(sortZone.dragFocusOwner).toBeNull();
            expect(sortZone.dragProxy, 'the terminal still ran').toBeNull()
        } finally {
            Neo.main.DomAccess.focus = realFocus
        }
    });

     test('Correctly handles placeholder in index calculation', async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        sortZone = container.sortZone;

        // Drag BtnB (index 1 in owner, index 1 in sortable)
        const data = {
            path: [{id: 'btnB', cls: ['neo-draggable'], rect: {left: 0, top: 0, width: 100, height: 100}}]
        };

        // Inject a fake placeholder to simulate the dragProxy creation side-effect
        sortZone.dragPlaceholder = {id: 'placeholder', vdom: {}, destroy: () => {}};

        await sortZone.onDragStart(data);

        // In a real scenario, the sortableItems array would now contain the placeholder at index 1
        // We manually simulate this since we mocked createDragProxy/dragStart
        sortZone.sortableItems[1] = sortZone.dragPlaceholder;

        // Move to index 2 (BtnD's position)
        sortZone.currentIndex = 2;

        await sortZone.onDragEnd({});

        // BtnB was at 1. BtnD was at 4.
        // Move 1 to 4.
        // Expected: [BtnA, Sep, BtnC, BtnD, BtnB]

        expect(container.items[0].id).toBe('btnA');
        expect(container.items[1].id).toBe('sep1');
        expect(container.items[2].id).toBe('btnC');
        expect(container.items[3].id).toBe('btnD');
        expect(container.items[4].id).toBe('btnB');
    });

    test('Treats non-reversed vertical layouts as forward sort direction', async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        sortZone = container.sortZone;
        container.layout.direction = 'column';

        await sortZone.onDragStart({
            path: [{id: 'btnA', cls: ['neo-draggable'], rect: {left: 0, top: 0, width: 100, height: 100}}]
        });

        expect(sortZone.sortDirection).toBe('vertical');
        expect(sortZone.reversedLayoutDirection).toBe(false);
        expect(sortZone.currentIndex).toBe(0)
    });

    test('Keeps explicit column-reverse layouts on the reverse sort path', async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        sortZone = container.sortZone;
        container.layout.direction = 'column-reverse';

        await sortZone.onDragStart({
            path: [{id: 'btnA', cls: ['neo-draggable'], rect: {left: 0, top: 0, width: 100, height: 100}}]
        });

        expect(sortZone.sortDirection).toBe('vertical');
        expect(sortZone.reversedLayoutDirection).toBe(true);
        expect(sortZone.currentIndex).toBe(0)
    });

    test('getPinnedItems defaults to sortableItems and pins/restores non-sortable siblings when overridden (#20605)', async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        sortZone = container.sortZone;

        const sortable = sortZone.getSortableItems();
        expect(sortZone.getPinnedItems(container.items, sortable)).toBe(sortable);

        let measuredIds = [];
        Container.prototype.getDomRect = ids => {
            measuredIds = ids;
            return Promise.resolve(ids.map((id, idx) => new Rectangle(
                idx === 0 ? 0 : (idx - 1) * 110,
                0,
                idx === 0 ? 550 : 100,
                32
            )))
        };

        sortZone.getPinnedItems = ownerItems => ownerItems;

        await sortZone.onDragStart({
            path: [{id: 'btnA', cls: ['neo-draggable'], rect: {left: 0, top: 0, width: 100, height: 32}}]
        });

        expect(measuredIds).toEqual([container.id, 'btnA', 'btnB', 'sep1', 'btnC', 'btnD']);
        expect(sortZone.sortableItems.map(item => item.id)).toEqual(['btnA', 'btnB', 'btnD']);
        expect(sortZone.itemRects.map(r => r.left)).toEqual([0, 110, 440]);
        expect(container.items[2].wrapperStyle).toMatchObject({position: 'absolute', left: '220px', top: '0px'});
        expect(container.items[3].wrapperStyle).toMatchObject({position: 'absolute', left: '330px', top: '0px'});

        await sortZone.onDragEnd({});

        expect(container.items[2].wrapperStyle.position).toBeNull();
        expect(container.items[3].wrapperStyle.position).toBeNull();
        expect(sortZone.pinnedItems).toBeNull()
    });

    test('getDragElement defaults to the item VDOM root and receives (draggedItem, handleNode) when overridden (#20605)', async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        sortZone = container.sortZone;

        const [btnA] = container.items;
        await sortZone.onDragStart({
            path: [{id: 'btnA', cls: ['neo-draggable'], rect: {left: 0, top: 0, width: 100, height: 32}}]
        });
        expect(sortZone.dragElement.id).toBe('btnA');
        await sortZone.onDragEnd({});

        const handleVdom           = {id: 'btnA__header', cls: ['col-header', 'neo-draggable'], tag: 'div', text: 'Header'};
        const handlePathDescriptor = {id: 'btnA__header', cls: ['col-header', 'neo-draggable'], rect: {left: 0, top: 0, width: 100, height: 32}, style: '', tagName: 'div'};
        btnA.vdom.cn = [handleVdom];
        await btnA.promiseUpdate();

        let receivedArgs = null;
        sortZone.dragHandleSelector = '.col-header';
        sortZone.getDragElement     = (draggedItem, handleNode) => {
            receivedArgs = {draggedItem, handleNode};
            return handleNode
        };

        await sortZone.onDragStart({
            path: [
                handlePathDescriptor,
                {id: 'btnA', cls: ['neo-button']}
            ]
        });

        expect(receivedArgs.draggedItem).toBe(btnA);
        expect(receivedArgs.handleNode).toBe(handleVdom);
        expect(receivedArgs.handleNode).not.toBe(handlePathDescriptor);
        expect(sortZone.dragElement).toBe(handleVdom);
        await sortZone.onDragEnd({})
    });

    test('Drag-trace ring buffer records events, caps per-drag size and trims old drags (#12886)', () => {
        const zone = Object.create(SortZone.prototype);

        SortZone.traces.length = 0;
        SortZone.activeTrace   = null;

        // No active trace -> events are dropped silently
        zone.traceEvent({t: 'move', x: 1});
        expect(SortZone.traces.length).toBe(0);

        // Active trace -> events accumulate with timestamps
        SortZone.activeTrace = {events: [], startedAt: Date.now(), zoneId: 'zone-1'};
        SortZone.traces.push(SortZone.activeTrace);

        zone.traceEvent({t: 'move', x: 100, i: 0});
        zone.traceEvent({t: 'switch', i1: 0, i2: 1});

        expect(SortZone.activeTrace.events.length).toBe(2);
        expect(SortZone.activeTrace.events[0].t).toBe('move');
        expect(typeof SortZone.activeTrace.events[0].ts).toBe('number');

        // Duplicate deliveries count-compress onto the previous event instead of appending
        zone.traceEvent({t: 'dup', x: 100});
        zone.traceEvent({t: 'dup', x: 100});
        expect(SortZone.activeTrace.events.length).toBe(2);
        expect(SortZone.activeTrace.events[1].dup).toBe(2);

        // Per-drag event cap (400) guards unbounded growth — dropping the OLDEST event,
        // keeping the tail (a drag's drop resolution is its most diagnostic part)
        SortZone.activeTrace.events.length = 0;
        for (let i = 0; i < 401; i++) {
            zone.traceEvent({t: 'move', x: i});
        }
        expect(SortZone.activeTrace.events.length).toBe(400);
        expect(SortZone.activeTrace.events[399].x).toBe(400);
        expect(SortZone.activeTrace.events[0].x).toBe(1);

        // Ring trims to traceLimit
        for (let i = 0; i < SortZone.traceLimit + 3; i++) {
            SortZone.traces.push({events: [], zoneId: `zone-${i}`});

            if (SortZone.traces.length > SortZone.traceLimit) {
                SortZone.traces.shift()
            }
        }

        expect(SortZone.traces.length).toBe(SortZone.traceLimit);

        SortZone.traces.length = 0;
        SortZone.activeTrace   = null
    });
});

test.describe('checkWindowBoundary — the re-entry Schmitt trigger (the false-re-entry reap)', () => {
    // Prototype-driven: the hysteresis decision chain is the unit. Geometry helper: a 1000×1000
    // boundary + a 100×100 proxy whose x-position dials the intersection ratio exactly —
    // ratioAt(f) places the proxy so intersectionArea/proxyArea === f.
    const BOUNDARY = {x: 0, y: 0, width: 1000, height: 1000, left: 0, top: 0, right: 1000, bottom: 1000};

    const proxyAt = f => {
        const x = 1000 - 100 * f;
        return {x, y: 450, width: 100, height: 100, left: x, top: 450, right: x + 100, bottom: 550}
    };

    const zoneFor = () => {
        const fired = [], continued = [];

        const zone = {
            boundaryContainerRect: BOUNDARY,
            detachThreshold      : 0.8,
            dragComponent        : {id: 'dragged'},
            dragPlaceholder      : {wrapperStyle: {}},
            indexMap             : [],
            isWindowDragging     : false,
            itemRects            : [],
            lastIntersectionRatio: 1,
            owner                : {items: []},
            reattachArmed        : false,
            reattachThreshold    : 0.6,
            fire                 : (name, data) => fired.push(name),
            onWindowDragContinue : () => continued.push(1),
            set(values) { Object.assign(this, values) }
        };

        const move = f => SortZone.prototype.checkWindowBoundary.call(zone, {proxyRect: proxyAt(f)});

        return {continued, fired, move, zone}
    };

    test('the reap sequence: exit at the band edge + one inward-jitter sample fires NO re-entry (the newborn popup survives)', () => {
        const {continued, fired, move, zone} = zoneFor();

        zone.lastIntersectionRatio = 0.85;

        move(0.79);                                     // crossing under detachThreshold, moving out
        expect(fired).toEqual(['dragBoundaryExit']);
        expect(zone.isWindowDragging).toBe(true);
        expect(zone.reattachArmed, 'slow exit inside the reattach zone starts UNarmed').toBe(false);

        move(0.795);                                    // the single post-exit jitter that used to reap
        move(0.85);                                     // even sustained inward drift without leaving
        expect(fired, 'no false dragBoundaryEntry — the pre-fix reap path').toEqual(['dragBoundaryExit']);
        expect(continued.length, 'the window drag CONTINUES instead').toBe(2)
    });

    test('genuine re-entry still works: leave below reattachThreshold, then return moving in', () => {
        const {fired, move, zone} = zoneFor();

        zone.lastIntersectionRatio = 0.85;

        move(0.79);                                     // exit
        move(0.5);                                      // demonstrably left — arms the trigger
        expect(zone.reattachArmed).toBe(true);

        move(0.65);                                     // rising back above reattachThreshold
        expect(fired).toEqual(['dragBoundaryExit', 'dragBoundaryEntry'])
    });

    test('band wobble between the thresholds never re-enters (hysteresis discipline)', () => {
        const {continued, fired, move, zone} = zoneFor();

        zone.lastIntersectionRatio = 0.85;

        move(0.79);
        for (const f of [0.7, 0.65, 0.75, 0.7, 0.78]) move(f);

        expect(fired).toEqual(['dragBoundaryExit']);
        expect(continued.length).toBe(5)
    });

    test('a single-move fling below reattachThreshold is PRE-armed: the direct return re-enters', () => {
        const {fired, move, zone} = zoneFor();

        zone.lastIntersectionRatio = 0.9;

        move(0.5);                                      // one move from deep-inside to below reattach
        expect(fired).toEqual(['dragBoundaryExit']);
        expect(zone.reattachArmed, 'exit already below reattachThreshold pre-arms').toBe(true);

        move(0.65);                                     // direct return, moving in
        expect(fired).toEqual(['dragBoundaryExit', 'dragBoundaryEntry'])
    })
});

test.describe('checkWindowBoundary — arming across the proxy-identity swap (the vessel stillbirth)', () => {
    // The move stream swaps proxy IDENTITY mid-window-drag: the in-window DOM proxy until the
    // vessel grant lands, the future vessel's dimensions afterwards. Arming earned in the small
    // proxy's scale must NOT discharge in the vessel's scale — the ratio jump at the swap sample
    // is a geometry artifact, not movement. Same 1000×1000 boundary; smallAt(f) is the 100×100
    // pre-grant proxy, vesselAt(f) the 320×240 post-grant proxy — each placed so
    // intersectionArea/proxyArea === f.
    const BOUNDARY = {x: 0, y: 0, width: 1000, height: 1000, left: 0, top: 0, right: 1000, bottom: 1000};

    const smallAt = f => {
        const x = 1000 - 100 * f;
        return {x, y: 450, width: 100, height: 100, left: x, top: 450, right: x + 100, bottom: 550}
    };

    const vesselAt = f => {
        const x = 1000 - 320 * f;
        return {x, y: 300, width: 320, height: 240, left: x, top: 300, right: x + 320, bottom: 540}
    };

    const zoneFor = () => {
        const fired = [], continued = [];

        const zone = {
            boundaryContainerRect: BOUNDARY,
            detachThreshold      : 0.8,
            dragComponent        : {id: 'dragged'},
            dragPlaceholder      : {wrapperStyle: {}},
            indexMap             : [],
            isWindowDragging     : false,
            itemRects            : [],
            lastIntersectionRatio: 1,
            owner                : {items: []},
            reattachArmed        : false,
            reattachThreshold    : 0.6,
            fire                 : name => fired.push(name),
            onWindowDragContinue : () => continued.push(1),
            set(values) { Object.assign(this, values) }
        };

        const move = rect => SortZone.prototype.checkWindowBoundary.call(zone, {proxyRect: rect});

        return {continued, fired, move, zone}
    };

    test('the stillbirth sequence: arming earned pre-swap must NOT discharge on the swap sample', () => {
        const {continued, fired, move, zone} = zoneFor();

        zone.lastIntersectionRatio = 0.85;

        move(smallAt(0.79));                            // exit — window-drag begins, dims seeded
        move(smallAt(0.5));                             // demonstrably left — arms in the SMALL scale
        expect(zone.reattachArmed).toBe(true);

        move(vesselAt(0.95));                           // the grant lands: vessel dims, ratio jumps
        expect(fired, 'the swap sample must not fire an entry — the vessel has not connected yet')
            .toEqual(['dragBoundaryExit']);
        expect(zone.reattachArmed, 'arming is re-earned in the NEW scale').toBe(false);
        expect(zone.lastProxyDims).toEqual({height: 240, width: 320});

        move(vesselAt(0.9));                            // still high in the new scale, disarmed
        expect(fired, 'no entry until re-entry is earned post-swap').toEqual(['dragBoundaryExit'])
    });

    test('genuine post-swap return still re-enters exactly once', () => {
        const {fired, move, zone} = zoneFor();

        zone.lastIntersectionRatio = 0.85;

        move(smallAt(0.79));
        move(smallAt(0.5));                             // armed in the small scale
        move(vesselAt(0.95));                           // swap — reseed + disarm
        move(vesselAt(0.4));                            // leaves below reattachThreshold — re-earns
        expect(zone.reattachArmed).toBe(true);

        move(vesselAt(0.65));                           // rising back across the threshold
        expect(fired).toEqual(['dragBoundaryExit', 'dragBoundaryEntry'])
    });

    test('a swap landing already below reattachThreshold re-arms immediately and skips the continue hook', () => {
        const {continued, fired, move, zone} = zoneFor();

        zone.lastIntersectionRatio = 0.85;

        move(smallAt(0.79));
        move(smallAt(0.3));                             // armed, one continue sample
        expect(continued.length).toBe(1);

        move(vesselAt(0.2));                            // swap sample far outside — reseed, stays armed
        expect(zone.reattachArmed).toBe(true);
        expect(continued.length, 'the swap sample is a reseed, not a movement — no continue call').toBe(1);
        expect(fired).toEqual(['dragBoundaryExit']);

        move(vesselAt(0.65));                           // genuine return in the vessel scale
        expect(fired).toEqual(['dragBoundaryExit', 'dragBoundaryEntry'])
    })
});

/**
 * @summary The slot model behind a reorder: switching two slots moves the right one past its neighbour
 * plus the gap it sat behind, keeps the swapped sizes in the model, and repeated switches return the
 * exact starting geometry in both directions. The header toolbars inherit this method, so the themed
 * margins between their items survive a drag that reorders them.
 */
test.describe('SortZone switchItems gap math', () => {
    const rect = (x, y, width, height) => Rectangle.clone({x, y, width, height});

    const zoneFor = async (direction, rects) => {
        const owner = Neo.create(Container, {
            appName, dragResortable: true,
            sortZoneConfig: {module: SortZone},
            items         : [{ntype: 'component'}, {ntype: 'component'}, {ntype: 'component'}]
        });

        await expect.poll(() => owner.sortZone).toBeTruthy();

        const zone = owner.sortZone;

        zone.sortDirection = direction;
        zone.reversedLayoutDirection = false;
        zone.itemRects = rects();
        zone.indexMap  = {0: 0, 1: 1, 2: 2};

        for (const item of owner.items) {
            item.wrapperStyle = {}
        }

        return {owner, zone}
    };

    const geometry = zone => zone.itemRects.map(({x, y, width, height}) => ({x, y, width, height}));

    test('a horizontal swap keeps the gap and the total span, both directions', async () => {
        const start         = () => [rect(0, 0, 100, 32), rect(120, 0, 150, 32), rect(290, 0, 200, 32)],
              startGeometry = geometry({itemRects: start()}),
              {owner, zone} = await zoneFor('horizontal', start);

        try {
            zone.switchItems(1, 2);

            expect(geometry(zone)).toEqual([
                {x: 0, y: 0, width: 100, height: 32},
                {x: 120, y: 0, width: 200, height: 32},
                {x: 340, y: 0, width: 150, height: 32}
            ]);
            expect(zone.itemRects[2].x - (zone.itemRects[1].x + zone.itemRects[1].width), 'gap stays 20').toBe(20);
            expect(owner.items[2].wrapperStyle, 'the wider item takes the left slot').toMatchObject({left: '120px', top: '0px'});
            expect(owner.items[1].wrapperStyle).toMatchObject({left: '340px', top: '0px'});

            zone.switchItems(2, 1);

            expect(geometry(zone), 'the reverse call lands on the start').toEqual(startGeometry);
            expect(owner.items[1].wrapperStyle).toMatchObject({left: '120px', top: '0px'});
            expect(owner.items[2].wrapperStyle).toMatchObject({left: '290px', top: '0px'})
        } finally {
            owner.destroy()
        }
    });

    test('a left traversal over two neighbours keeps every gap, with different widths', async () => {
        const {owner, zone} = await zoneFor('horizontal', () => [
            rect(0, 0, 100, 32), rect(120, 0, 150, 32), rect(290, 0, 200, 32)
        ]);

        try {
            zone.switchItems(1, 2);
            zone.switchItems(0, 1);

            const [a, b, c] = zone.itemRects;

            expect({a: [a.x, a.width], b: [b.x, b.width], c: [c.x, c.width]}).toEqual({a: [0, 200], b: [220, 100], c: [340, 150]});
            expect(b.x - (a.x + a.width), 'first gap stays 20').toBe(20);
            expect(c.x - (b.x + b.width), 'second gap stays 20').toBe(20);
            expect(c.x + c.width, 'total span is unchanged').toBe(490)
        } finally {
            owner.destroy()
        }
    });

    test('repeated switches in both directions do not drift the geometry', async () => {
        const start         = () => [rect(0, 0, 100, 32), rect(120, 0, 150, 32), rect(290, 0, 200, 32)],
              startGeometry = geometry({itemRects: start()}),
              {owner, zone} = await zoneFor('horizontal', start);

        try {
            for (let round = 0; round < 4; round++) {
                zone.switchItems(1, 2);
                zone.switchItems(2, 1);
                expect(geometry(zone), `round ${round}`).toEqual(startGeometry)
            }
        } finally {
            owner.destroy()
        }
    });

    test('a vertical swap keeps the gap in y, both directions, with different heights', async () => {
        const {owner, zone} = await zoneFor('vertical', () => [
            rect(0, 0, 200, 40), rect(0, 60, 200, 90), rect(0, 170, 200, 120)
        ]);

        try {
            const untouched = {...owner.items[2].wrapperStyle};

            zone.switchItems(0, 1);

            expect(geometry(zone).map(({y, height}) => [y, height])).toEqual([[0, 90], [110, 40], [170, 120]]);
            expect(zone.itemRects[1].y - (zone.itemRects[0].y + zone.itemRects[0].height), 'gap stays 20').toBe(20);
            expect(owner.items[1].wrapperStyle, 'the taller item takes the top slot').toMatchObject({left: '0px', top: '0px'});
            expect(owner.items[0].wrapperStyle).toMatchObject({left: '0px', top: '110px'});
            expect(owner.items[2].wrapperStyle, 'the untouched slot keeps its style').toEqual(untouched);

            zone.switchItems(1, 0);

            expect(geometry(zone).map(({y, height}) => [y, height])).toEqual([[0, 40], [60, 90], [170, 120]]);
            expect(owner.items[1].wrapperStyle, 'the reverse switch returns each item to its slot').toMatchObject({top: '60px'});
            expect(owner.items[0].wrapperStyle).toMatchObject({top: '0px'})
        } finally {
            owner.destroy()
        }
    });
});

/**
 * @summary A drag end restores nothing onto components the drop destroyed meanwhile.
 *
 * A drop that re-projects the source can destroy the zone's owner and items while the drag-end latch waits.
 * A destroyed component no longer owns a vdom, so a restore written onto it reached the vdom template its
 * class shares with every later instance: closing a popup after such a drop rebuilt main's dock shell from
 * containers that all started `flex: none`.
 */
test.describe('SortZone drag end after the drop destroyed the owner', () => {
    /**
     * @summary A stand-in component whose setters record what a restore writes onto it.
     * @param {String}  id
     * @param {Array}   writes
     * @param {Boolean} isDestroyed
     * @returns {Object}
     */
    function spyComponent(id, writes, isDestroyed) {
        const component = {dragResortable: true, id, isDestroyed, removeCls: Component.prototype.removeCls};
        let   cls       = ['neo-no-animation', 'keep-toolbar-class'];

        ['cls', 'style', 'wrapperStyle'].forEach(key => Object.defineProperty(component, key, {
            get: () => key === 'cls' ? [...cls] : {},
            set: value => {
                if (key === 'cls') {
                    cls = value
                }
                writes.push(`${id}.${key}`)
            }
        }));

        return component
    }

    /**
     * @summary A zone at the end of a two-item drag that sorted nothing.
     * @param {Boolean} destroyed Whether the owner, the items and the dragged item are destroyed
     * @returns {{writes: String[], zone: Object}}
     */
    function endedZone(destroyed) {
        const writes = [],
              items  = [spyComponent('tab-0', writes, destroyed), spyComponent('tab-1', writes, destroyed)];

        return {writes, zone: {
            currentIndex  : 0,
            dragComponent : items[0],
            dragEnd       : () => {},
            dragFocusOwner: null,
            isResortable  : SortZone.prototype.isResortable,
            itemStyles    : [{}, {}],
            owner         : spyComponent('toolbar', writes, destroyed),
            ownerStyle    : {height: null, minWidth: null, position: null, width: null},
            sortableItems : items,
            startIndex    : 0,
            timeout       : () => Promise.resolve(),
            traceEvent    : () => {}
        }}
    }

    test('a destroyed owner, its items and the dragged item take no restore; live ones do', async () => {
        const destroyed = endedZone(true),
              live      = endedZone(false);

        await SortZone.prototype.processDragEnd.call(destroyed.zone, {cancelled: false});
        await SortZone.prototype.processDragEnd.call(live.zone,      {cancelled: false});

        expect(destroyed.writes, 'nothing is written onto destroyed components').toEqual([]);
        expect(live.writes, 'the control: a live owner and live items get their styles back')
            .toEqual(['toolbar.style', 'tab-0.wrapperStyle', 'tab-1.wrapperStyle', 'tab-0.wrapperStyle'])
    });

    test('a tab header drag end leaves a destroyed toolbar\'s cls alone; a live one loses its no-animation cls', async () => {
        const destroyed = endedZone(true),
              live      = endedZone(false);

        await TabHeaderSortZone.prototype.processDragEnd.call(destroyed.zone, {cancelled: false});
        await TabHeaderSortZone.prototype.processDragEnd.call(live.zone,      {cancelled: false});
        await Promise.resolve();

        expect(destroyed.writes, 'nothing is written onto destroyed components').toEqual([]);
        expect(live.writes.filter(key => key === 'toolbar.cls')).toHaveLength(1);
        expect(live.zone.owner.cls).toEqual(['keep-toolbar-class'])
    })
});
