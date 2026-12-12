/**
 * @file test/playwright/unit/grid/StoreOwnership.spec.mjs
 * @summary A grid destroys the store it built from a config, with itself or when another store replaces it, and
 * leaves a store it was given alive: the rule `Neo.data.Store` applies to the Model it creates.
 *
 * @see Neo.grid.Container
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
        name             : 'GridStoreOwnershipTest',
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import GridContainer  from '../../../../src/grid/Container.mjs';
import StateProvider  from '../../../../src/state/Provider.mjs';
import Store          from '../../../../src/data/Store.mjs';

const
    rows        = () => [{id: 1, name: 'Ada'}, {id: 2, name: 'Grace'}, {id: 3, name: 'Vega'}],
    storeConfig = () => ({module: Store, data: rows(), keyProperty: 'id'}),
    makeStore   = () => Neo.create(Store, {data: rows(), keyProperty: 'id'}),
    makeGrid    = config => Neo.create(GridContainer, {
        appName: 'GridStoreOwnershipTest',
        columns: [{dataField: 'name', text: 'Name'}],
        ...config
    }),
    // a destroyed instance leaves the instance manager
    isAlive     = store => Neo.get(store.id) === store;

test.describe('Neo.grid.Container store ownership', () => {
    test('a grid destroys the store it built from a config', () => {
        const
            grid  = makeGrid({store: storeConfig()}),
            store = grid.store;

        expect(store).toBeInstanceOf(Store);
        expect(store.count).toBe(3);

        grid.destroy();

        expect(isAlive(store), 'the built store goes with the grid').toBe(false)
    });

    test('a grid leaves a store instance it was given alive, for every other grid on it', () => {
        const
            store = makeStore(),
            gridA = makeGrid({store}),
            gridB = makeGrid({store});

        gridA.destroy();

        expect(isAlive(store), 'a given store stays').toBe(true);
        expect(store.count).toBe(3);
        expect(gridB.store).toBe(store);

        store.add({id: 4, name: 'Mnemosyne'});
        expect(gridB.store.count).toBe(4);

        gridB.destroy();
        expect(isAlive(store)).toBe(true);

        store.destroy()
    });

    test('replacing a built store destroys it; replacing a given store leaves it alive', () => {
        const
            grid   = makeGrid({store: storeConfig()}),
            builtA = grid.store;

        grid.store = storeConfig();

        const builtB = grid.store;

        expect(isAlive(builtA), 'a built store goes when another replaces it').toBe(false);
        expect(isAlive(builtB)).toBe(true);

        const givenC = makeStore();

        grid.store = givenC;
        expect(isAlive(builtB), 'replaced by a given store, it still goes').toBe(false);

        const givenD = makeStore();

        grid.store = givenD;
        expect(isAlive(givenC), 'a given store stays when replaced').toBe(true);

        grid.destroy();
        expect(isAlive(givenD), 'and when the grid goes').toBe(true);

        givenC.destroy();
        givenD.destroy()
    });

    test('setting the store to null releases a built store, and the next built store goes with the grid', () => {
        const
            grid   = makeGrid({store: storeConfig()}),
            builtA = grid.store;

        grid.store = null;

        expect(grid.store).toBe(null);
        expect(isAlive(builtA)).toBe(false);

        grid.store = storeConfig();

        const builtB = grid.store;

        grid.destroy();
        expect(isAlive(builtB)).toBe(false)
    });

    test('a store bound through a parent state provider is borrowed', () => {
        const
            parent = Neo.create(Component, {
                appName      : 'GridStoreOwnershipTest',
                stateProvider: {module: StateProvider, stores: {people: storeConfig()}}
            }),
            store  = parent.getStateProvider().getStore('people'),
            grid   = makeGrid({bind: {store: 'stores.people'}, parentId: parent.id});

        expect(grid.store, 'the binding resolved').toBe(store);

        grid.destroy();

        expect(isAlive(store), 'the provider keeps its store').toBe(true);
        expect(parent.getStateProvider().getStore('people')).toBe(store);

        store.add({id: 4, name: 'Edited'});
        const replacement = makeGrid({bind: {store: 'stores.people'}, parentId: parent.id});
        expect(replacement.store).toBe(store);
        expect(replacement.store.count).toBe(4);
        replacement.destroy();
        parent.destroy()
    });

    test('a built store an app destroyed first leaves the grid\'s destroy clean', () => {
        const
            grid  = makeGrid({store: storeConfig()}),
            store = grid.store;

        store.destroy();

        expect(() => grid.destroy()).not.toThrow();
        expect(isAlive(store)).toBe(false)
    })
});
