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
    makeStore   = () => Neo.create(storeConfig()),
    makeView    = config => Neo.create(Component, {appName, ...config}),
    isAlive     = store => Neo.get(store.id) === store,
    listenerCount = (store, event) => store.toJSON().listeners[event]?.length || 0;

test.describe('Neo.sitemap.Component store ownership', () => {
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

    test('a view destroys the store it built from a config', () => {
        const
            view  = makeView({store: storeConfig()}),
            store = view.store;

        expect(store).toBeInstanceOf(Store);
        expect(store.count).toBe(3);

        view.destroy();

        expect(isAlive(store), 'the built store goes with the view').toBe(false)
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

    test('a built store an app destroyed first leaves the view\'s destroy clean', () => {
        const
            view  = makeView({store: storeConfig()}),
            store = view.store;

        store.destroy();

        expect(() => view.destroy()).not.toThrow();
        expect(isAlive(store)).toBe(false)
    })
});
