import {setup} from '../../setup.mjs';

const appName = 'CollectionBaseTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Collection      from '../../../../src/collection/Base.mjs';
import Model           from '../../../../src/data/Model.mjs';
import RecordFactory   from '../../../../src/data/RecordFactory.mjs';
import Store           from '../../../../src/data/Store.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';

/**
 * @summary Tests for Neo.collection.Base
 * This suite tests the fundamental CRUD (Create, Read, Update, Delete) operations,
 * as well as sorting, filtering, and cloning functionalities of the base Collection class.
 * Ensuring the stability of Neo.collection.Base is critical as it is the foundation
 * for all data stores and collections within the framework.
 */
// `describe.serial` is REQUIRED: `collection` is created by 'Create collection' and mutated in
// sequence by the later arms (Modify inserts, Sort re-sorts the modified state, Clone/Filter read
// it), so the arms share one evolving instance rather than each building its own.
test.describe.serial('Neo.collection.Base', () => {
    let collection, collection2, collection3;

    test('Create collection', () => {
        collection = Neo.create(Collection, {
            keyProperty: 'githubId',
            items: [
                {country: 'Germany',  firstname: 'Tobias', githubId: 'tobiu',         lastname: 'Uhlig'},
                {country: 'Germany',  firstname: 'Tobias', githubId: 'tobiu2',        lastname: 'Uhlig2'},
                {country: 'USA',      firstname: 'Rich',   githubId: 'rwaters',       lastname: 'Waters'},
                {country: 'Germany',  firstname: 'Nils',   githubId: 'mrsunshine',    lastname: 'Dehl'},
                {country: 'USA',      firstname: 'Gerard', githubId: 'camtnbikerrwc', lastname: 'Horan'},
                {country: 'Slovakia', firstname: 'Jozef',  githubId: 'jsakalos',      lastname: 'Sakalos'}
            ],
            sorters: [
                {direction: 'ASC',  property: 'firstname'},
                {direction: 'DESC', property: 'lastname'}
            ]
        });

        expect(collection.count).toBe(6);
        expect(collection.map.size).toBe(6);
    });

    test('Modify collection items', () => {
        collection.add({country: 'Germany', firstname: 'Bastian', githubId: 'bhaustein', lastname: 'Haustein'});

        expect(collection.count).toBe(7);
        expect(collection.map.size).toBe(7);

        collection.remove('bhaustein');

        expect(collection.count).toBe(6);
        expect(collection.map.size).toBe(6);

        collection.insert(1, [
            {country: 'Germany',   firstname: 'Bastian', githubId: 'bhaustein', lastname: 'Haustein'},
            {country: 'Argentina', firstname: 'Max',     githubId: 'elmasse',   lastname: 'Fierro'}
        ]);

        expect(collection.count).toBe(8);
        expect(collection.map.size).toBe(8);

        collection.insert(1, {country: 'Croatia', firstname: 'Grgur', githubId: 'grgur', lastname: 'Grisogono'});

        expect(collection.count).toBe(9);
        expect(collection.map.size).toBe(9);

        expect(collection.getRange(1, 4)).toEqual([
            {country: 'USA',      firstname: 'Gerard', githubId: 'camtnbikerrwc', lastname: 'Horan'},
            {country: 'Croatia',  firstname: 'Grgur',  githubId: 'grgur',         lastname: 'Grisogono'},
            {country: 'Slovakia', firstname: 'Jozef',  githubId: 'jsakalos',      lastname: 'Sakalos'}
        ]);

        expect(collection.indexOf('elmasse')).toBe(4);
    });

    test('Classify null as non-item while preserving object-like items', () => {
        const nullCollection = Neo.create(Collection, {
            items: [{id: 'keep'}]
        });
        const model = Neo.create(Model, {
            fields: [{name: 'id'}]
        });
        const record      = RecordFactory.createRecord(model, {id: 'record'});
        const neoInstance = Neo.create(Collection, {items: []});

        expect(nullCollection.isItem(null)).toBe(false);
        expect(nullCollection.isItem({id: 'plain'})).toBe(true);
        expect(nullCollection.isItem(record)).toBe(true);
        expect(nullCollection.isItem(neoInstance)).toBe(true);

        expect(() => nullCollection.remove(null)).not.toThrow();
        expect(nullCollection.count).toBe(1);
        expect(nullCollection.getRange()).toEqual([{id: 'keep'}]);
    });

    test('Sort collection items', () => {
        collection.sorters = [
            {direction: 'DESC', property: 'lastname'},
            {direction: 'ASC',  property: 'firstname'}
        ];

        expect(collection.getRange()).toEqual([
            {country: 'USA',       firstname: 'Rich',    githubId: 'rwaters',       lastname: 'Waters'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu2',        lastname: 'Uhlig2'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu',         lastname: 'Uhlig'},
            {country: 'Slovakia',  firstname: 'Jozef',   githubId: 'jsakalos',      lastname: 'Sakalos'},
            {country: 'USA',       firstname: 'Gerard',  githubId: 'camtnbikerrwc', lastname: 'Horan'},
            {country: 'Germany',   firstname: 'Bastian', githubId: 'bhaustein',     lastname: 'Haustein'},
            {country: 'Croatia',   firstname: 'Grgur',   githubId: 'grgur',         lastname: 'Grisogono'},
            {country: 'Argentina', firstname: 'Max',     githubId: 'elmasse',       lastname: 'Fierro'},
            {country: 'Germany',   firstname: 'Nils',    githubId: 'mrsunshine',    lastname: 'Dehl'}
        ]);

        collection.sorters[0].property = 'country';

        expect(collection.getRange()).toEqual([
            {country: 'USA',       firstname: 'Gerard',  githubId: 'camtnbikerrwc', lastname: 'Horan'},
            {country: 'USA',       firstname: 'Rich',    githubId: 'rwaters',       lastname: 'Waters'},
            {country: 'Slovakia',  firstname: 'Jozef',   githubId: 'jsakalos',      lastname: 'Sakalos'},
            {country: 'Germany',   firstname: 'Bastian', githubId: 'bhaustein',     lastname: 'Haustein'},
            {country: 'Germany',   firstname: 'Nils',    githubId: 'mrsunshine',    lastname: 'Dehl'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu2',        lastname: 'Uhlig2'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu',         lastname: 'Uhlig'},
            {country: 'Croatia',   firstname: 'Grgur',   githubId: 'grgur',         lastname: 'Grisogono'},
            {country: 'Argentina', firstname: 'Max',     githubId: 'elmasse',       lastname: 'Fierro'}
        ]);
    });

    test('Clone collection', () => {
        collection2 = collection.clone();

        // todo: clone should use the current filters & sorters
        expect(collection2.getRange()).toEqual([
            {country: 'USA',       firstname: 'Rich',    githubId: 'rwaters',       lastname: 'Waters'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu2',        lastname: 'Uhlig2'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu',         lastname: 'Uhlig'},
            {country: 'Slovakia',  firstname: 'Jozef',   githubId: 'jsakalos',      lastname: 'Sakalos'},
            {country: 'USA',       firstname: 'Gerard',  githubId: 'camtnbikerrwc', lastname: 'Horan'},
            {country: 'Germany',   firstname: 'Bastian', githubId: 'bhaustein',     lastname: 'Haustein'},
            {country: 'Croatia',   firstname: 'Grgur',   githubId: 'grgur',         lastname: 'Grisogono'},
            {country: 'Argentina', firstname: 'Max',     githubId: 'elmasse',       lastname: 'Fierro'},
            {country: 'Germany',   firstname: 'Nils',    githubId: 'mrsunshine',    lastname: 'Dehl'}
        ]);

        collection2.sorters = [
            {direction: 'ASC',  property: 'firstname'},
            {direction: 'DESC', property: 'lastname'}
        ];

        expect(collection2.getRange()).toEqual([
            {country: 'Germany',   firstname: 'Bastian', githubId: 'bhaustein',     lastname: 'Haustein'},
            {country: 'USA',       firstname: 'Gerard',  githubId: 'camtnbikerrwc', lastname: 'Horan'},
            {country: 'Croatia',   firstname: 'Grgur',   githubId: 'grgur',         lastname: 'Grisogono'},
            {country: 'Slovakia',  firstname: 'Jozef',   githubId: 'jsakalos',      lastname: 'Sakalos'},
            {country: 'Argentina', firstname: 'Max',     githubId: 'elmasse',       lastname: 'Fierro'},
            {country: 'Germany',   firstname: 'Nils',    githubId: 'mrsunshine',    lastname: 'Dehl'},
            {country: 'USA',       firstname: 'Rich',    githubId: 'rwaters',       lastname: 'Waters'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu2',        lastname: 'Uhlig2'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu',         lastname: 'Uhlig'}
        ]);

        collection2.filters = [
            {property: 'firstname', value: 'Tobias'}
        ];

        expect(collection2.getRange()).toEqual([
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu2',        lastname: 'Uhlig2'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu',         lastname: 'Uhlig'}
        ]);

        collection2.add(
            {country: 'France',    firstname: 'Nigel',   githubId: 'NigeWhite',     lastname: 'White'}
        );

        expect(collection2.getRange()).toEqual([
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu2',        lastname: 'Uhlig2'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu',         lastname: 'Uhlig'}
        ]);

        expect(collection2.isFiltered()).toBeTruthy();

        collection2.filters[0].disabled = true;

        expect(collection2.getRange()).toEqual([
            {country: 'Germany',   firstname: 'Bastian', githubId: 'bhaustein',     lastname: 'Haustein'},
            {country: 'USA',       firstname: 'Gerard',  githubId: 'camtnbikerrwc', lastname: 'Horan'},
            {country: 'Croatia',   firstname: 'Grgur',   githubId: 'grgur',         lastname: 'Grisogono'},
            {country: 'Slovakia',  firstname: 'Jozef',   githubId: 'jsakalos',      lastname: 'Sakalos'},
            {country: 'Argentina', firstname: 'Max',     githubId: 'elmasse',       lastname: 'Fierro'},
            {country: 'France',    firstname: 'Nigel',   githubId: 'NigeWhite',     lastname: 'White'},
            {country: 'Germany',   firstname: 'Nils',    githubId: 'mrsunshine',    lastname: 'Dehl'},
            {country: 'USA',       firstname: 'Rich',    githubId: 'rwaters',       lastname: 'Waters'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu2',        lastname: 'Uhlig2'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu',         lastname: 'Uhlig'},
        ]);

        expect(collection2.isFiltered()).toBeFalsy();

        collection2.filters[0].disabled = false;

        expect(collection2.isFiltered()).toBeTruthy();

        expect(collection2.getRange()).toEqual([
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu2',        lastname: 'Uhlig2'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu',         lastname: 'Uhlig'}
        ]);

        collection2.clearFilters();

        expect(collection2.getRange()).toEqual([
            {country: 'Germany',   firstname: 'Bastian', githubId: 'bhaustein',     lastname: 'Haustein'},
            {country: 'USA',       firstname: 'Gerard',  githubId: 'camtnbikerrwc', lastname: 'Horan'},
            {country: 'Croatia',   firstname: 'Grgur',   githubId: 'grgur',         lastname: 'Grisogono'},
            {country: 'Slovakia',  firstname: 'Jozef',   githubId: 'jsakalos',      lastname: 'Sakalos'},
            {country: 'Argentina', firstname: 'Max',     githubId: 'elmasse',       lastname: 'Fierro'},
            {country: 'France',    firstname: 'Nigel',   githubId: 'NigeWhite',     lastname: 'White'},
            {country: 'Germany',   firstname: 'Nils',    githubId: 'mrsunshine',    lastname: 'Dehl'},
            {country: 'USA',       firstname: 'Rich',    githubId: 'rwaters',       lastname: 'Waters'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu2',        lastname: 'Uhlig2'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu',         lastname: 'Uhlig'},
        ]);

        collection2.clearSorters(true);

        expect(collection2.getRange()).toEqual([
            {country: 'France',    firstname: 'Nigel',   githubId: 'NigeWhite',     lastname: 'White'},
            {country: 'USA',       firstname: 'Rich',    githubId: 'rwaters',       lastname: 'Waters'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu2',        lastname: 'Uhlig2'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu',         lastname: 'Uhlig'},
            {country: 'Slovakia',  firstname: 'Jozef',   githubId: 'jsakalos',      lastname: 'Sakalos'},
            {country: 'USA',       firstname: 'Gerard',  githubId: 'camtnbikerrwc', lastname: 'Horan'},
            {country: 'Germany',   firstname: 'Bastian', githubId: 'bhaustein',     lastname: 'Haustein'},
            {country: 'Croatia',   firstname: 'Grgur',   githubId: 'grgur',         lastname: 'Grisogono'},
            {country: 'Argentina', firstname: 'Max',     githubId: 'elmasse',       lastname: 'Fierro'},
            {country: 'Germany',   firstname: 'Nils',    githubId: 'mrsunshine',    lastname: 'Dehl'}
        ]);
    });

    test('Filter collection', () => {
        collection3 = collection.clone();

        expect(collection3.getRange()).toEqual([
            {country: 'USA',       firstname: 'Rich',    githubId: 'rwaters',       lastname: 'Waters'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu2',        lastname: 'Uhlig2'},
            {country: 'Germany',   firstname: 'Tobias',  githubId: 'tobiu',         lastname: 'Uhlig'},
            {country: 'Slovakia',  firstname: 'Jozef',   githubId: 'jsakalos',      lastname: 'Sakalos'},
            {country: 'USA',       firstname: 'Gerard',  githubId: 'camtnbikerrwc', lastname: 'Horan'},
            {country: 'Germany',   firstname: 'Bastian', githubId: 'bhaustein',     lastname: 'Haustein'},
            {country: 'Croatia',   firstname: 'Grgur',   githubId: 'grgur',         lastname: 'Grisogono'},
            {country: 'Argentina', firstname: 'Max',     githubId: 'elmasse',       lastname: 'Fierro'},
            {country: 'Germany',   firstname: 'Nils',    githubId: 'mrsunshine',    lastname: 'Dehl'}
        ]);

        collection3.remove('mrsunshine');
        collection3.remove('elmasse');

        expect(collection3.count).toBe(7);

        collection3.filters = [{
            includeEmptyValues: true,
            operator          : 'like',
            property          : 'firstname',
            value             : 'a'
        }];

        expect(collection3.count).toBe(4);
        expect(collection3.allItems.count).toBe(7);

        collection3.add([
            {country: 'Argentina', firstname: 'Max',     githubId: 'elmasse',       lastname: 'Fierro'},
            {country: 'Germany',   firstname: 'Nils',    githubId: 'mrsunshine',    lastname: 'Dehl'}
        ]);

        expect(collection3.count).toBe(5);
        expect(collection3.allItems.count).toBe(9);
    });

    test('Add & remove at same time', () => {
        collection = Neo.create(Collection, {
            items: [
                {id: 'a'},
                {id: 'b'},
                {id: 'c'},
                {id: 'd'},
                {id: 'e'},
                {id: 'f'}
            ]
        });

        collection.splice(2, [{id: 'a'}, {id: 'd'}, {id: 'f'}], [{id: 'x'}, {id: 'y'}, {id: 'z'}]);

        expect(collection.getRange()).toEqual([
            {id: 'b'},
            {id: 'c'},
            {id: 'x'},
            {id: 'y'},
            {id: 'z'},
            {id: 'e'}
        ]);
    });

    test('Move collection items', () => {
        let moveCollection = Neo.create(Collection, {
            items: [
                {id: 'a'},
                {id: 'b'},
                {id: 'c'},
                {id: 'd'},
                {id: 'e'}
            ]
        });

        expect(moveCollection.getRange()).toEqual([{id: 'a'}, {id: 'b'}, {id: 'c'}, {id: 'd'}, {id: 'e'}]);

        // Move item forward
        moveCollection.move(1, 2);
        expect(moveCollection.getRange()).toEqual([{id: 'a'}, {id: 'c'}, {id: 'b'}, {id: 'd'}, {id: 'e'}]);

        // Swap adjacent items (backward)
        moveCollection.move(2, 1);
        expect(moveCollection.getRange()).toEqual([{id: 'a'}, {id: 'b'}, {id: 'c'}, {id: 'd'}, {id: 'e'}]);

        // Move item backward
        moveCollection.move(3, 1);
        expect(moveCollection.getRange()).toEqual([{id: 'a'}, {id: 'd'}, {id: 'b'}, {id: 'c'}, {id: 'e'}]);

        // Move item forward
        moveCollection.move(1, 3);
        expect(moveCollection.getRange()).toEqual([{id: 'a'}, {id: 'b'}, {id: 'c'}, {id: 'd'}, {id: 'e'}]);

        // Swap adjacent items (forward)
        moveCollection.move(0, 1);
        expect(moveCollection.getRange()).toEqual([{id: 'b'}, {id: 'a'}, {id: 'c'}, {id: 'd'}, {id: 'e'}]);

        // Swap adjacent items (backward)
        moveCollection.move(1, 0);
        expect(moveCollection.getRange()).toEqual([{id: 'a'}, {id: 'b'}, {id: 'c'}, {id: 'd'}, {id: 'e'}]);

        // Move to end
        moveCollection.move(0, 4);
        expect(moveCollection.getRange()).toEqual([{id: 'b'}, {id: 'c'}, {id: 'd'}, {id: 'e'}, {id: 'a'}]);

        // Move to start
        moveCollection.move(4, 0);
        expect(moveCollection.getRange()).toEqual([{id: 'a'}, {id: 'b'}, {id: 'c'}, {id: 'd'}, {id: 'e'}]);
    });

    test('Filter collection with undefined items', () => {
        let collection = Neo.create(Collection, {
            items: [
                {id: 1, value: 'a'},
                {id: 2, value: 'b'}
            ]
        });

        // Simulate data corruption
        collection._items.push(undefined);
        collection.count++;

        // Apply filter
        collection.filters = [{
            property: 'value',
            value   : 'a'
        }];

        // Should not throw and result should exclude undefined
        expect(collection.count).toBe(1);
        expect(collection.getAt(0).id).toBe(1);
    });
    test('updateKey on unfiltered and filtered collections', () => {
        let collection = Neo.create(Collection, {
            keyProperty: 'id',
            items: [
                {id: 1, name: 'Alice', active: true},
                {id: 2, name: 'Bob',   active: false},
                {id: 3, name: 'Charlie', active: true}
            ]
        });

        // Test updateKey on unfiltered collection
        let item1 = collection.get(1);
        collection.updateKey(item1, 10);

        expect(collection.get(1) || null).toBeNull();
        expect(collection.get(10)).toBe(item1);
        expect(item1.id).toBe(10);

        // Filter the collection
        collection.filters = [{
            property: 'active',
            value   : true
        }];

        expect(collection.count).toBe(2);
        expect(collection.allItems.count).toBe(3);

        // Test updateKey on filtered collection
        let item3 = collection.get(3);
        collection.updateKey(item3, 30);

        expect(collection.get(3) || null).toBeNull();
        expect(collection.get(30)).toBe(item3);
        expect(item3.id).toBe(30);

        // Verify that allItems is also updated correctly
        expect(collection.allItems.get(3) || null).toBeNull();
        expect(collection.allItems.get(30)).toBe(item3);
    });

    test('splice bypasses per-item isFilteredItem when no effective filters exist and evaluates when filtered', () => {
        let collection = Neo.create(Collection, {
            keyProperty: 'id',
            filters    : [{property: 'active', value: null, includeEmptyValues: true}]
        });

        let   isFilteredCalls = 0;
        const origIsFiltered  = collection.isFilteredItem.bind(collection);
        collection.isFilteredItem = item => {
            isFilteredCalls++;
            return origIsFiltered(item);
        };

        collection.add([
            {id: 1, active: true},
            {id: 2, active: false}
        ]);

        expect(isFilteredCalls).toBe(0);
        expect(collection.count).toBe(2);

        collection.filters = [{property: 'active', value: true}];
        isFilteredCalls = 0;

        collection.add([
            {id: 3, active: true},
            {id: 4, active: false}
        ]);

        expect(isFilteredCalls).toBe(2);
        expect(collection.count).toBe(2);
        expect(collection.allItems.count).toBe(4);
    });
});

/**
 * @summary clear(false) must empty the filtered view without deleting those rows from allItems.
 * clear(true) still clears both; ordinary splice/remove still mirrors.
 */
test.describe('Neo.collection.Base — clear(false) preserves allItems', () => {
    const created = [];

    test.afterEach(() => {
        created.splice(0).forEach(instance => instance.destroy())
    });

    function filteredCollection() {
        const collection = Neo.create(Collection, {
            keyProperty: 'id',
            items      : [
                {id: 1, group: 'a'},
                {id: 2, group: 'a'},
                {id: 3, group: 'b'}
            ]
        });

        created.push(collection);
        collection.filters = [{property: 'group', value: 'a'}];

        expect(collection.count).toBe(2);
        expect(collection.allItems.count).toBe(3);

        return collection
    }

    test('clear(false) empties the filtered view, fires mutate, and leaves allItems intact', () => {
        const collection    = filteredCollection();
        let   mutatePayload = null;

        collection.on('mutate', data => {
            mutatePayload = data
        });

        collection.clear(false);

        expect(collection.count).toBe(0);
        expect(collection.map.size).toBe(0);
        expect(collection.allItems.count).toBe(3);
        expect(collection.allItems.items.map(item => item.id)).toEqual([1, 2, 3]);
        expect(mutatePayload?.removedItems?.map(item => item.id)).toEqual([1, 2]);

        collection.clearFilters();

        expect(collection.count).toBe(3);
        expect(collection.items.map(item => item.id)).toEqual([1, 2, 3])
    });

    test('clear(true) / clear() clears both the filtered view and allItems', () => {
        const collection = filteredCollection();

        collection.clear(true);

        expect(collection.count).toBe(0);
        expect(collection.map.size).toBe(0);
        expect(collection.allItems.count).toBe(0);

        const collection2 = filteredCollection();

        collection2.clear();

        expect(collection2.count).toBe(0);
        expect(collection2.allItems.count).toBe(0)
    });

    test('clearSilent(false) preserves allItems; clearSilent(true) clears both; neither fires mutate', () => {
        const collection  = filteredCollection();
        let   mutateCount = 0;

        collection.on('mutate', () => mutateCount++);

        collection.clearSilent(false);

        expect(collection.count).toBe(0);
        expect(collection.map.size).toBe(0);
        expect(collection.allItems.count).toBe(3);
        expect(mutateCount).toBe(0);

        const collection2 = filteredCollection();

        collection2.on('mutate', () => mutateCount++);
        collection2.clearSilent(true);

        expect(collection2.count).toBe(0);
        expect(collection2.allItems.count).toBe(0);
        expect(mutateCount).toBe(0)
    });

    test('ordinary splice(0, count) / remove() on a filtered collection still mirrors into allItems', () => {
        const collection = filteredCollection();

        collection.splice(0, collection.count);

        expect(collection.count).toBe(0);
        expect(collection.allItems.count).toBe(1);
        expect(collection.allItems.items.map(item => item.id)).toEqual([3]);

        const collection2 = filteredCollection();

        collection2.remove(collection2.get(1));

        expect(collection2.count).toBe(1);
        expect(collection2.allItems.count).toBe(2);
        expect(collection2.allItems.map.has(1)).toBe(false);
        expect(collection2.allItems.map.has(2)).toBe(true);
        expect(collection2.allItems.map.has(3)).toBe(true)
    });

    test('clear(false) on a filtered Store leaves allItems intact for clearFilters()', () => {
        const store = Neo.create(Store, {
            keyProperty: 'id',
            model      : {
                module: Model,
                fields: [
                    {name: 'id',    type: 'Integer'},
                    {name: 'group', type: 'String'}
                ]
            },
            data: [
                {id: 1, group: 'a'},
                {id: 2, group: 'a'},
                {id: 3, group: 'b'}
            ]
        });

        created.push(store);
        store.filters = [{property: 'group', value: 'a'}];

        expect(store.count).toBe(2);
        expect(store.allItems.count).toBe(3);

        store.clear(false);

        expect(store.count).toBe(0);
        expect(store.allItems.count).toBe(3);

        store.clearFilters();

        expect(store.count).toBe(3);
        expect(store.items.map(item => item.id)).toEqual([1, 2, 3])
    });
});

/**
 * @summary updateKey must preserve visibility boundaries, migrate valueBandsMap,
 * and splice() must never delete an unrelated item when a map key is absent from _items.
 */
test.describe('Neo.collection.Base — updateKey visibility & valueBandsMap', () => {
    const created = [];

    test.afterEach(() => {
        created.splice(0).forEach(instance => instance.destroy())
    });

    test('updateKey() on a filtered-out item updates allItems without bleeding into visible map, and remove(newKey) preserves visible items', () => {
        const collection = Neo.create(Collection, {
            keyProperty: 'id',
            items      : [
                {id: 1, name: 'Alice',   active: true},
                {id: 2, name: 'Bob',     active: false},
                {id: 3, name: 'Charlie', active: true}
            ]
        });

        created.push(collection);
        collection.filters = [{property: 'active', value: true}];

        expect(collection.count).toBe(2);
        expect(collection.allItems.count).toBe(3);
        expect(collection.map.has(2)).toBe(false);

        const events = [];
        collection.on('updateKey', data => events.push(data));

        const hidden = collection.allItems.get(2);
        collection.updateKey(hidden, 20);

        expect(hidden.id).toBe(20);
        expect(collection.map.has(2)).toBe(false);
        expect(collection.map.has(20)).toBe(false);
        expect(collection.get(20)).toBeNull();
        expect(collection.allItems.map.has(2)).toBe(false);
        expect(collection.allItems.get(20)).toBe(hidden);
        expect(collection.items.map(item => item.id)).toEqual([1, 3]);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({item: hidden, newKey: 20, oldKey: 2, scope: collection});

        // Removing the renamed hidden item must remove it from allItems without deleting any visible item
        collection.remove(20);

        expect(collection.count).toBe(2);
        expect(collection.items.map(item => item.id)).toEqual([1, 3]);
        expect(collection.map.has(1)).toBe(true);
        expect(collection.map.has(3)).toBe(true);
        expect(collection.allItems.count).toBe(2);
        expect(collection.allItems.get(20)).toBeNull();
        expect(collection.allItems.items.map(item => item.id)).toEqual([1, 3])
    });

    test('updateKey() on a visible item migrates valueBandsMap and updates map and allItems.map', () => {
        const collection = Neo.create(Collection, {
            keyProperty       : 'id',
            valueBandingFields: ['group'],
            items             : [
                {id: 1, group: 'a', active: true},
                {id: 2, group: 'a', active: true},
                {id: 3, group: 'b', active: true},
                {id: 4, group: 'b', active: false}
            ]
        });

        created.push(collection);
        collection.filters = [{property: 'active', value: true}];

        const visible  = collection.get(2),
              oldBands = collection.valueBandsMap.get(2),
              events   = [];

        expect(oldBands).toEqual({group: true});
        expect(collection.valueBandsMap.has(4)).toBe(false);

        collection.on('updateKey', data => events.push(data));
        collection.updateKey(visible, 20);

        expect(collection.map.has(2)).toBe(false);
        expect(collection.get(20)).toBe(visible);
        expect(collection.allItems.map.has(2)).toBe(false);
        expect(collection.allItems.get(20)).toBe(visible);
        expect(collection.valueBandsMap.has(2)).toBe(false);
        expect(collection.valueBandsMap.get(20)).toEqual(oldBands);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({item: visible, newKey: 20, oldKey: 2, scope: collection});

        // Re-keying a hidden item must not insert into valueBandsMap either
        collection.updateKey(collection.allItems.get(4), 40);

        expect(collection.valueBandsMap.has(4)).toBe(false);
        expect(collection.valueBandsMap.has(40)).toBe(false)
    });

    test('splice() removal loop ignores dangling map entries instead of splicing index -1', () => {
        const collection = Neo.create(Collection, {
            keyProperty: 'id',
            items      : [
                {id: 1, name: 'First'},
                {id: 2, name: 'Last'}
            ]
        });

        created.push(collection);

        // Simulate a map entry absent from _items
        collection.map.set(99, {id: 99, name: 'Ghost'});
        collection.remove(99);

        expect(collection.count).toBe(2);
        expect(collection.items.map(item => item.id)).toEqual([1, 2]);
        expect(collection.map.has(99)).toBe(false)
    });

    test('a long list leaves in one pass over the items, with the same result as one by one', () => {
        const [bulk, single] = [0, 1].map(() => {
            const collection = Neo.create(Collection, {
                items          : Array.from({length: 1000}, (_, id) => ({id})),
                trackInternalId: true
            });

            created.push(collection);
            return collection
        });

        const ids = Array.from({length: 300}, (_, i) => i * 7 % 1000); // not in the order of the items

        let searches = 0,
            event;

        bulk._items.indexOf = function(...args) {
            searches++;
            return Array.prototype.indexOf.apply(this, args)
        };

        bulk.on('mutate', data => event = data);
        bulk.map.set(5000, {id: 5000}); // the map knows it, the items do not

        // Keys and items mixed, one key twice, one that nobody knows
        bulk.remove([...ids.map((id, i) => i % 2 ? id : bulk.get(id)), ids[0], 4000, 5000]);
        ids.forEach(id => single.remove(id));

        expect(searches).toBe(0);
        expect(event.removedItems.map(item => item.id)).toEqual(ids);
        expect(bulk.items).toHaveLength(700);
        expect(bulk.items.map(item => item.id)).toEqual(single.items.map(item => item.id));
        expect([...bulk.map.keys()]).toEqual([...single.map.keys()]);
        expect(bulk.internalIdMap.size).toBe(single.internalIdMap.size);
        expect(bulk.count).toBe(700)
    });
});
