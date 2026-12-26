/**
 * @file test/playwright/unit/component/ViewStoreOwnership.spec.mjs
 * @summary Gallery and Helix destroy the store they built from a config, with themselves or when another store
 * replaces it, and leave a store they were given alive.
 *
 * @see Neo.component.Gallery
 * @see Neo.component.Helix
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
        name             : 'ViewStoreOwnershipTest',
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Gallery        from '../../../../src/component/Gallery.mjs';
import Helix          from '../../../../src/component/Helix.mjs';
import Store          from '../../../../src/data/Store.mjs';

const
    appName     = 'ViewStoreOwnershipTest',
    rows        = () => [{id: 1, image: 'a.jpg'}, {id: 2, image: 'b.jpg'}, {id: 3, image: 'c.jpg'}],
    storeConfig = () => ({
        module     : Store,
        data       : rows(),
        keyProperty: 'id',
        model      : {fields: [{name: 'id', type: 'Integer'}, {name: 'image', type: 'String'}]}
    }),
    makeStore   = () => Neo.create(storeConfig()),
    isAlive     = store => Neo.get(store.id) === store,
    loadCount   = store => store.toJSON().listeners.load?.length || 0,
    views       = {Gallery, Helix};

for (const [name, View] of Object.entries(views)) {
    const makeView = config => Neo.create(View, {appName, ...config});

    test.describe(`Neo.component.${name} store ownership`, () => {
        test('a view leaves a store instance it was given alive, for every other view on it', () => {
            const
                store = makeStore(),
                a     = makeView({store}),
                b     = makeView({store});

            a.store = null;

            expect(b.store).toBe(store);
            expect(isAlive(store), 'a given store stays').toBe(true);
            expect(loadCount(store), 'the surviving view keeps its listener').toBe(1);

            a.destroy();
            expect(isAlive(store)).toBe(true);
            expect(loadCount(store)).toBe(1);

            b.destroy();
            expect(isAlive(store), 'and when the last view goes').toBe(true);
            expect(loadCount(store), 'no listener outlives its view').toBe(0);

            store.destroy()
        });

        test('assigning the very same store keeps ownership and listener counts', () => {
            const
                store = makeStore(),
                view  = makeView({store});

            view.store = store;

            expect(view.store).toBe(store);
            expect(isAlive(store)).toBe(true);
            expect(loadCount(store)).toBe(1);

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

        test('destroying a view removes its listener before any subsequent event', () => {
            const
                store = makeStore(),
                view  = makeView({store});

            expect(loadCount(store)).toBe(1);

            view.destroy();

            expect(loadCount(store)).toBe(0);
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
    })
}
