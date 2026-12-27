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
    isAlive     = store => Neo.get(store.id) === store,
    loadCount   = store => store.toJSON().listeners.load?.length || 0,
    // a fresh Store carries one internal `sort` listener (Store#construct)
    sortCount   = store => store.toJSON().listeners.sort?.length || 0,
    views       = {Gallery, Helix};

let created = [];

const makeStore = () => {
    const store = Neo.create(storeConfig());
    created.push(store);
    return store
};

for (const [name, View] of Object.entries(views)) {
    // Helix binds `sort` in addition to `load`; Gallery relies on the store re-firing a sort as `load`.
    const
        boundSort = name === 'Helix' ? 2 : 1,
        makeView  = config => {
            const view = Neo.create(View, {appName, ...config});
            created.push(view);
            return view
        };

    test.describe(`Neo.component.${name} store ownership`, () => {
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
            expect(loadCount(store), 'the surviving view keeps its listener').toBe(1);
            expect(sortCount(store), 'the surviving view keeps its sort listener').toBe(boundSort);

            a.destroy();
            expect(isAlive(store)).toBe(true);
            expect(loadCount(store)).toBe(1);
            expect(sortCount(store)).toBe(boundSort);

            b.destroy();
            expect(isAlive(store), 'and when the last view goes').toBe(true);
            expect(loadCount(store), 'no listener outlives its view').toBe(0);
            expect(sortCount(store), 'no sort listener outlives its view').toBe(1);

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
            expect(sortCount(store)).toBe(boundSort);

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
            expect(loadCount(store)).toBe(1);
            expect(sortCount(store)).toBe(boundSort);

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

            expect(loadCount(oldStore)).toBe(0);
            expect(loadCount(newStore)).toBe(1);
            expect(sortCount(oldStore)).toBe(1);
            expect(sortCount(newStore)).toBe(boundSort);

            oldStore.add({id: 4, image: 'd.jpg'});
            expect(calls, 'the old store no longer drives the view').toBe(0);

            newStore.add({id: 4, image: 'd.jpg'});
            expect(calls, 'the new store does').toBe(1);

            view.destroy();
            oldStore.destroy();
            newStore.destroy()
        });

        test('destroying a view removes its listener before any subsequent event', () => {
            const
                store = makeStore(),
                view  = makeView({store});

            expect(loadCount(store)).toBe(1);
            expect(sortCount(store)).toBe(boundSort);

            view.destroy();

            expect(loadCount(store)).toBe(0);
            expect(sortCount(store)).toBe(1);
            expect(isAlive(store)).toBe(true);

            store.destroy()
        });

        test('a surviving view still responds to its store after another view detaches or is destroyed', () => {
            const
                store = makeStore(),
                a     = makeView({store}),
                b     = makeView({store}),
                calls = {a: 0, b: 0};

            a.createItems = () => calls.a++;
            b.createItems = () => calls.b++;

            store.add({id: 4, image: 'd.jpg'});
            expect(calls, 'both views respond while attached').toEqual({a: 1, b: 1});

            a.store = null;
            store.add({id: 5, image: 'e.jpg'});
            expect(calls, 'the detached view stops, the surviving view keeps responding').toEqual({a: 1, b: 2});

            a.destroy();
            store.add({id: 6, image: 'f.jpg'});
            expect(calls).toEqual({a: 1, b: 3});

            b.destroy();
            store.destroy()
        });

        if (name === 'Helix') {
            test('sort reaches the surviving view and stops for the detached one', () => {
                const
                    store = makeStore(),
                    a     = makeView({store}),
                    b     = makeView({store}),
                    calls = {a: 0, b: 0};

                for (const [key, view] of [['a', a], ['b', b]]) {
                    view[Symbol.for('itemsMounted')] = true;
                    view.applyItemTransitions       = () => calls[key]++
                }

                store.sort({property: 'id', direction: 'DESC'});
                expect(calls, 'sort reaches both views').toEqual({a: 1, b: 1});

                a.store = null;
                store.sort({property: 'id', direction: 'ASC'});
                expect(calls, 'the detached view stops, the surviving view keeps responding').toEqual({a: 1, b: 2});

                a.destroy();
                store.sort({property: 'id', direction: 'DESC'});
                expect(calls).toEqual({a: 1, b: 3});

                b.destroy();
                store.destroy()
            })
        }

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
