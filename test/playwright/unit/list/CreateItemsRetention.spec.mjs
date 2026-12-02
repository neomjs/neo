import {setup} from '../../setup.mjs';

const appName = 'CreateItemsRetentionTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import List           from '../../../../src/list/Base.mjs';
import Store          from '../../../../src/data/Store.mjs';
import VDomUpdate     from '../../../../src/manager/VDomUpdate.mjs';

function createList(extraConfig={}, data=null) {
    const store = Neo.create(Store, {
        keyProperty: 'id',
        model      : {
            fields: [
                {name: 'id',   type: 'Integer'},
                {name: 'name', type: 'String'}
            ]
        },
        data
    });

    return Neo.create(List, {
        appName,
        store,
        ...extraConfig
    })
}

test.describe('Neo.list.Base#createItems unmounted callback retention (#23105)', () => {
    test('repeated createItems() while unmounted coalesces onto a single VDomUpdate callback and fires once on render', async () => {
        const list = createList();

        // Drain Store#onConstructed's deferred load-check microtask before populating store.data
        await Promise.resolve();
        await Promise.resolve();

        let createItemsEvents = 0;

        list.on('createItems', () => {
            createItemsEvents++
        });

        // Simulate an unmounted list (e.g. closed menu list) receiving repeated store refreshes
        list.vnodeInitialized    = false;
        list.isVnodeInitializing = false;

        for (let i = 0; i < 50; i++) {
            list.store.data = [{id: i + 1, name: `Item ${i + 1}`}];
            list.createItems()
        }

        const callbacks = VDomUpdate.promiseCallbackMap.get(list.id) ?? [];

        expect(callbacks.length).toBe(1);
        expect(list.vdom.cn).toHaveLength(1);
        expect(list.vdom.cn[0].html).toBe('Item 50');

        // Once initialized, the single coalesced callback resolves and emits createItems once
        await list.initVnode();

        expect(createItemsEvents).toBe(1);
        expect(list.createItemsUpdateEntry).toBeNull();

        // Initialized-but-unmounted refreshes also coalesce onto a single callback
        list.mounted = false;

        for (let i = 0; i < 20; i++) {
            list.store.data = [{id: 100 + i, name: `Unmounted ${i}`}];
            list.createItems()
        }

        expect((VDomUpdate.promiseCallbackMap.get(list.id) ?? []).length).toBe(1);

        // Once mounted, the single coalesced callback settles and subsequent mounted updates fire normally
        list.mounted = true;
        await list.promiseUpdate();
        expect(createItemsEvents).toBe(2);

        list.store.data = [{id: 199, name: 'Mounted item'}];
        await list.promiseUpdate();

        expect(createItemsEvents).toBe(3);

        list.destroy()
    });

    test('repeated store loads while isVnodeInitializing attach at most one mounted listener', () => {
        const list = createList();

        let mountedListenerRegistrations = 0,
            createItemsCalls             = 0;

        const origOn          = list.on.bind(list),
              origCreateItems = list.createItems.bind(list);

        list.on = (...args) => {
            if (args[0] === 'mounted') {
                mountedListenerRegistrations++
            }
            return origOn(...args)
        };
        list.createItems = (...args) => {
            createItemsCalls++;
            return origCreateItems(...args)
        };

        list.mounted             = false;
        list.isVnodeInitializing = true;

        for (let i = 0; i < 25; i++) {
            list.store.data = [{id: i + 1, name: `Pending ${i + 1}`}]
        }

        expect(list.pendingCreateItemsOnMount).toBe(true);
        expect(mountedListenerRegistrations).toBe(1);
        expect(createItemsCalls).toBe(0);

        // When mounted fires, the single deferred createItems() runs once and clears the flag
        list.isVnodeInitializing = false;
        list.fire('mounted', list.id);

        expect(list.pendingCreateItemsOnMount).toBe(false);
        expect(createItemsCalls).toBe(1);

        list.destroy()
    });

    test('real Store filter after initial VDOM collection stays bounded and emits createItems for the later flight', async () => {
        const list = createList({}, [
            {id: 1, name: 'Alpha'},
            {id: 2, name: 'Beta'}
        ]);

        await Promise.resolve();
        await Promise.resolve();

        let createItemsEvents = 0;

        list.on('createItems', () => {
            createItemsEvents++
        });

        list.vnodeInitialized    = false;
        list.isVnodeInitializing = false;
        list.createItems();

        expect((VDomUpdate.promiseCallbackMap.get(list.id) ?? []).length).toBe(1);

        // Gate Flight 1 inside createVnodeTree right after initVnode() claims Flight 1's callbacks
        const origCreateVnodeTree = list.createVnodeTree.bind(list);
        let   releaseFirstFlight,
              flightOneEntered;

        const firstFlightReady = new Promise(resolve => {
            flightOneEntered = resolve
        });

        list.createVnodeTree = async (...args) => {
            list.createVnodeTree = origCreateVnodeTree;
            flightOneEntered();
            await new Promise(resolve => {
                releaseFirstFlight = resolve
            });
            return origCreateVnodeTree(...args)
        };

        const initPromise = list.initVnode(true);
        await firstFlightReady;

        // Apply real Store filters after Flight 1 claimed its callbacks; repeated mid-flight filters stay bounded
        list.store.filters = [{property: 'name', value: 'Beta'}];
        list.store.filters = [{property: 'name', value: 'Alpha'}];

        const midFlightCallbacks = VDomUpdate.promiseCallbackMap.get(list.id) ?? [];

        expect(midFlightCallbacks.length).toBe(2);
        expect(midFlightCallbacks[0].claimed).toBe(true);
        expect(midFlightCallbacks[1].claimed).toBeUndefined();

        // Release Flight 1; Flight 1 emits once, then Flight 2 settles with the filtered item and emits again
        releaseFirstFlight();
        await initPromise;
        await list.promiseUpdate();

        expect(createItemsEvents).toBe(2);
        expect(list.vdom.cn).toHaveLength(1);
        expect(list.vdom.cn[0].html).toContain('Alpha');
        expect(list.createItemsUpdateEntry).toBeNull();
        expect(VDomUpdate.promiseCallbackMap.has(list.id)).toBe(false);

        list.destroy()
    });

    test('destroying an unmounted list with a pending createItems update clears cleanly without unhandled rejections', async () => {
        const list = createList({}, [{id: 1, name: 'Initial'}]);

        let unhandled = null;

        const onUnhandled = reason => {
            unhandled = reason
        };

        process.on('unhandledRejection', onUnhandled);

        try {
            list.vnodeInitialized    = false;
            list.isVnodeInitializing = false;
            list.createItems();
            list.createItems();
            expect((VDomUpdate.promiseCallbackMap.get(list.id) ?? []).length).toBe(1);

            list.destroy();
            await Promise.resolve();
            await Promise.resolve();

            expect(unhandled).toBeNull();
            expect(VDomUpdate.promiseCallbackMap.has(list.id)).toBe(false)
        } finally {
            process.off('unhandledRejection', onUnhandled)
        }
    })
});
