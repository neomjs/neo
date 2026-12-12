/**
 * @file test/playwright/unit/list/StoreOwnership.spec.mjs
 * @summary A list destroys the store it built from a config, with itself or when another store replaces it, and
 * leaves a store it was given alive: the rule `Neo.data.Store` applies to the Model it creates.
 *
 * @see Neo.list.Base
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
        name             : 'ListStoreOwnershipTest',
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Container      from '../../../../src/container/Base.mjs';
import List           from '../../../../src/list/Base.mjs';
import StateProvider  from '../../../../src/state/Provider.mjs';
import Store          from '../../../../src/data/Store.mjs';

const
    rows        = () => [{id: 1, name: 'Ada'}, {id: 2, name: 'Grace'}, {id: 3, name: 'Vega'}],
    storeConfig = () => ({
        module     : Store,
        data       : rows(),
        keyProperty: 'id',
        model      : {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]}
    }),
    makeStore   = () => Neo.create(storeConfig()),
    makeList    = config => Neo.create(List, {
        appName     : 'ListStoreOwnershipTest',
        displayField: 'name',
        ...config
    }),
    // a destroyed instance leaves the instance manager
    isAlive     = store => Neo.get(store.id) === store;

test.describe('Neo.list.Base store ownership', () => {
    test('a list destroys the store it built from a config', () => {
        const
            list  = makeList({store: storeConfig()}),
            store = list.store;

        expect(store).toBeInstanceOf(Store);
        expect(store.count).toBe(3);

        list.destroy();

        expect(isAlive(store), 'the built store goes with the list').toBe(false)
    });

    test('a list leaves a store instance it was given alive, for every other list on it', () => {
        const
            store = makeStore(),
            listA = makeList({store}),
            listB = makeList({store});

        listA.destroy();

        expect(isAlive(store), 'a given store stays').toBe(true);
        expect(store.count).toBe(3);
        expect(listB.store).toBe(store);

        store.add({id: 4, name: 'Mnemosyne'});
        expect(listB.store.count).toBe(4);

        listB.destroy();
        expect(isAlive(store)).toBe(true);

        store.destroy()
    });

    test('replacing a built store destroys it; replacing a given store leaves it alive', () => {
        const
            list   = makeList({store: storeConfig()}),
            builtA = list.store;

        list.store = storeConfig();

        const builtB = list.store;

        expect(isAlive(builtA), 'a built store goes when another replaces it').toBe(false);
        expect(isAlive(builtB)).toBe(true);

        const givenC = makeStore();

        list.store = givenC;
        expect(isAlive(builtB), 'replaced by a given store, it still goes').toBe(false);

        const givenD = makeStore();

        list.store = givenD;
        expect(isAlive(givenC), 'a given store stays when replaced').toBe(true);

        list.destroy();
        expect(isAlive(givenD), 'and when the list goes').toBe(true);

        givenC.destroy();
        givenD.destroy()
    });

    test('a store bound through a parent state provider is borrowed', () => {
        const
            item   = {module: List, displayField: 'name', bind: {store: 'stores.people'}},
            parent = Neo.create(Container, {
                appName      : 'ListStoreOwnershipTest',
                items        : [{...item}, {...item}],
                stateProvider: {module: StateProvider, stores: {people: storeConfig()}}
            }),
            store  = parent.getStateProvider().getStore('people');

        expect(parent.items[0].store).toBe(store);
        expect(parent.items[1].store).toBe(store);
        parent.removeAt(0);
        expect(isAlive(store)).toBe(true);

        store.getAt(0).name = 'Edited';
        parent.add({...item});
        expect(parent.items[1].store).toBe(store);
        expect(parent.items[1].store.getAt(0).name).toBe('Edited');

        parent.destroy();
        expect(isAlive(store)).toBe(false)
    });

    test('a built store an app destroyed first leaves the list\'s destroy clean', () => {
        const
            list  = makeList({store: storeConfig()}),
            store = list.store;

        store.destroy();

        expect(() => list.destroy()).not.toThrow();
        expect(isAlive(store)).toBe(false)
    })
});
