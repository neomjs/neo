/**
 * @file test/playwright/unit/sitemap/StoreOwnership.spec.mjs
 * @summary The sitemap component destroys the store it built from a config, with itself or when another store
 * replaces it, and leaves a store it was given alive.
 *
 * @see Neo.sitemap.Component
 */

import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : 'SitemapStoreOwnershipTest',
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/sitemap/Component.mjs';
import Store          from '../../../../src/sitemap/Store.mjs';

const
    appName = 'SitemapStoreOwnershipTest',
    rows    = () => [
        {id: 1, name: 'Home',    action: '/',        column: 0},
        {id: 2, name: 'Docs',    action: '/docs',    column: 0},
        {id: 3, name: 'Install', action: '/install', column: 1}
    ],
    storeConfig = () => ({
        module: Store,
        data  : rows()
    }),
    isAlive       = store => Neo.get(store.id) === store,
    listenerCount = (store, event) => store.toJSON().listeners[event]?.length || 0;

let created = [];

const makeStore = () => {
    const store = Neo.create(storeConfig());
    created.push(store);
    return store
};

const makeView = config => {
    const view = Neo.create(Component, {appName, ...config});
    created.push(view);
    return view
};

test.describe('Neo.sitemap.Component store ownership', () => {
    test.beforeEach(() => {
        created = []
    });

    test.afterEach(() => {
        created.forEach(instance => instance.isDestroyed || instance.destroy());
        created = []
    });

    test('a view leaves a store instance it was given alive, for every other view on it', () => {
        const
            store = makeStore(),
            a     = makeView({store}),
            b     = makeView({store});

        a.store = null;

        expect(b.store).toBe(store);
        expect(isAlive(store), 'a given store stays').toBe(true);
        expect(listenerCount(store, 'load'), 'the surviving view keeps its listener').toBe(1);

        a.destroy();
        expect(isAlive(store)).toBe(true);
        expect(listenerCount(store, 'load')).toBe(1);

        b.destroy();
        expect(isAlive(store), 'and when the last view goes').toBe(true);
        expect(listenerCount(store, 'load'), 'no listener outlives its view').toBe(0);
        expect(listenerCount(store, 'filter')).toBe(0);
        expect(listenerCount(store, 'recordChange')).toBe(0);

        store.destroy()
    });

    test('assigning the very same store keeps ownership and listener counts', () => {
        const
            store = makeStore(),
            view  = makeView({store});

        view.store = store;

        expect(view.store).toBe(store);
        expect(isAlive(store)).toBe(true);
        expect(listenerCount(store, 'load')).toBe(1);

        view.destroy();
        expect(isAlive(store)).toBe(true);

        store.destroy()
    });

    test('reassigning a built store to itself keeps it alive until the view goes', () => {
        const
            view  = makeView({store: storeConfig()}),
            store = view.store;

        view.store = store;

        expect(view.store).toBe(store);
        expect(isAlive(store)).toBe(true);
        expect(listenerCount(store, 'load')).toBe(1);
        expect(listenerCount(store, 'filter')).toBe(1);
        expect(listenerCount(store, 'recordChange')).toBe(1);

        view.destroy();
        expect(isAlive(store), 'the built store still goes with the view').toBe(false)
    });

    test('a view destroys the store it built from a config', () => {
        const
            view  = makeView({store: storeConfig()}),
            store = view.store;

        expect(store).toBeInstanceOf(Store);
        expect(store.count).toBe(3);

        view.destroy();

        expect(isAlive(store), 'the built store goes with the view').toBe(false)
    });

    test('a store class or null builds an owned default store destroyed on replacement and teardown', () => {
        const view = makeView({store: Store});

        expect(view.store).toBeInstanceOf(Store);
        expect(isAlive(view.store)).toBe(true);

        const classBuilt = view.store;
        view.store = null;
        expect(isAlive(classBuilt), 'a class-built store goes when replaced').toBe(false);

        const defaultBuilt = view.store;
        expect(defaultBuilt).toBeInstanceOf(Store);
        expect(defaultBuilt).not.toBe(classBuilt);
        expect(isAlive(defaultBuilt)).toBe(true);

        view.destroy();
        expect(isAlive(defaultBuilt), 'a null-built store goes with the view').toBe(false)
    });

    test('replacing a built store destroys it; replacing a given store leaves it alive', () => {
        const
            view   = makeView({store: storeConfig()}),
            builtA = view.store;

        view.store = storeConfig();

        const builtB = view.store;

        expect(isAlive(builtA), 'a built store goes when another replaces it').toBe(false);
        expect(isAlive(builtB)).toBe(true);

        const givenC = makeStore();

        view.store = givenC;
        expect(isAlive(builtB), 'replaced by a given store, it still goes').toBe(false);

        const givenD = makeStore();

        view.store = givenD;
        expect(isAlive(givenC), 'a given store stays when replaced').toBe(true);

        view.destroy();
        expect(isAlive(givenD), 'and when the view goes').toBe(true);

        givenC.destroy();
        givenD.destroy()
    });

    test('replacing a store moves the view listeners to the new store', () => {
        const
            oldStore = makeStore(),
            newStore = makeStore(),
            view     = makeView({store: oldStore});
        let calls = 0;

        view.createItems = () => calls++;

        view.store = newStore;
        calls      = 0; // afterSetStore renders the replacement store once

        expect(listenerCount(oldStore, 'load')).toBe(0);
        expect(listenerCount(oldStore, 'filter')).toBe(0);
        expect(listenerCount(oldStore, 'recordChange')).toBe(0);
        expect(listenerCount(newStore, 'load')).toBe(1);
        expect(listenerCount(newStore, 'filter')).toBe(1);
        expect(listenerCount(newStore, 'recordChange')).toBe(1);

        oldStore.add({id: 4, name: 'Blog', action: '/blog', column: 1});
        expect(calls, 'the old store no longer drives the view').toBe(0);

        newStore.add({id: 4, name: 'Blog', action: '/blog', column: 1});
        expect(calls, 'the new store does').toBe(1);

        view.destroy();
        oldStore.destroy();
        newStore.destroy()
    });

    test('destroying a view removes its listeners before any subsequent event', () => {
        const
            store = makeStore(),
            view  = makeView({store});

        expect(listenerCount(store, 'load')).toBe(1);
        expect(listenerCount(store, 'filter')).toBe(1);
        expect(listenerCount(store, 'recordChange')).toBe(1);

        view.destroy();

        expect(listenerCount(store, 'load')).toBe(0);
        expect(listenerCount(store, 'filter')).toBe(0);
        expect(listenerCount(store, 'recordChange')).toBe(0);
        expect(isAlive(store)).toBe(true);

        store.destroy()
    });

    test('a surviving view still responds to load, filter and record changes after another view detaches', () => {
        const
            store = makeStore(),
            a     = makeView({store}),
            b     = makeView({store}),
            calls = {a: 0, b: 0};

        a.createItems = () => calls.a++;
        b.createItems = () => calls.b++;

        store.add({id: 4, name: 'Blog', action: '/blog', column: 1});
        expect(calls, 'both views respond to load').toEqual({a: 1, b: 1});

        a.store = null;
        expect(listenerCount(store, 'load'), 'detaching removes every listener immediately').toBe(1);
        expect(listenerCount(store, 'filter')).toBe(1);
        expect(listenerCount(store, 'recordChange')).toBe(1);

        store.filters = [{property: 'name', value: 'Home'}];
        expect(calls, 'filter reaches only the surviving view').toEqual({a: 1, b: 2});

        store.getAt(0).name = 'Start';
        expect(calls, 'recordChange reaches only the surviving view').toEqual({a: 1, b: 3});

        a.destroy();
        store.filters = [];
        expect(calls).toEqual({a: 1, b: 4});

        b.destroy();
        store.destroy()
    });

    test('a built store an app destroyed first leaves the view\'s destroy clean', () => {
        const
            view  = makeView({store: storeConfig()}),
            store = view.store;

        store.destroy();

        expect(() => view.destroy()).not.toThrow();
        expect(isAlive(store)).toBe(false)
    })
});
