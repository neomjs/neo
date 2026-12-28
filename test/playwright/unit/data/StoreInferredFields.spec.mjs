/**
 * @file test/playwright/unit/data/StoreInferredFields.spec.mjs
 * @summary A store without a model keeps the fields of its data: keys become untyped fields, later rows add
 * fields, declared fields stay unchanged, and a shared field-less model is not mutated.
 *
 * @see Neo.data.Store#inferFields
 * @see Neo.data.Model#addFields
 * @see https://github.com/neomjs/neo/issues/25295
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
        name             : 'StoreInferredFieldsTest',
        vnodeInitialising: false
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import GridContainer   from '../../../../src/grid/Container.mjs';
import List            from '../../../../src/list/Base.mjs';
import Model           from '../../../../src/data/Model.mjs';
import RecordFactory   from '../../../../src/data/RecordFactory.mjs';
import Store           from '../../../../src/data/Store.mjs';
import TableContainer  from '../../../../src/table/Container.mjs';
import TreeList        from '../../../../src/tree/List.mjs';
import VdomHelper      from '../../../../src/vdom/Helper.mjs';
import '../../../../src/vdom/util/DomApiVnodeCreator.mjs';

test.describe('Neo.data.Store without a model keeps the fields of its data (#25295)', () => {
    let owned;

    test.beforeEach(() => owned = []);
    test.afterEach(() => owned.reverse().forEach(instance => instance.destroy()));

    const create = config => {
        const store = Neo.create(Store, config);
        owned.push(store);
        return store
    };

    test('the example from the issue gives name, amount and done, and toJSON returns them', () => {
        const store = create({data: [
            {id: 1, name: 'Alpha', amount: 12.5},
            {id: 2, name: 'Beta',  done: true}
        ]});

        expect(store.model.fields.map(field => field.name)).toEqual(['id', 'name', 'amount', 'done']);
        expect(store.getAt(0).name).toBe('Alpha');
        expect(store.getAt(0).amount).toBe(12.5);
        expect(store.getAt(1).done).toBe(true);
        expect(store.getAt(0).toJSON()).toEqual({id: 1, name: 'Alpha', amount: 12.5});
        expect(store.getAt(1).toJSON()).toEqual({id: 2, name: 'Beta', done: true})
    });

    for (const autoInitRecords of [true, false]) {
        test(`data, add() and url behave the same (eager=${autoInitRecords})`, async () => {
            const rows = () => [
                {id: 1, name: 'Alpha', amount: 12.5},
                {id: 2, name: 'Beta',  done: true}
            ];
            const assertRows = store => {
                expect(store.getAt(0).name).toBe('Alpha');
                expect(store.getAt(0).amount).toBe(12.5);
                expect(store.getAt(1).done).toBe(true);
                expect(JSON.parse(JSON.stringify(store.getAt(0).toJSON()))).toEqual(rows()[0]);
                expect(JSON.parse(JSON.stringify(store.getAt(1).toJSON()))).toEqual(rows()[1])
            };

            const fromData = create({autoInitRecords, data: rows()});
            assertRows(fromData);

            const fromAdd = create({autoInitRecords});
            fromAdd.add(rows());
            assertRows(fromAdd);

            const fromUrl = create({autoInitRecords, url: 'inferred-fields.json'});
            await fromUrl.ready();
            await fromUrl.urlPipelinePromise;
            fromUrl.pipeline.read = async () => ({data: rows()});
            await fromUrl.load();
            assertRows(fromUrl)
        })
    }

    for (const autoInitRecords of [true, false]) {
        test(`a key only a later row brings works on that record and fires one recordChange (eager=${autoInitRecords})`, () => {
            const store  = create({autoInitRecords, data: [{id: 1, name: 'Alpha'}, {id: 2, name: 'Beta'}]}),
                  first  = store.getAt(0),
                  events = [];

            store.add({id: 3, name: 'Gamma', done: true});

            const third = store.get(3);

            expect(third.done).toBe(true);
            expect(first.done).toBeUndefined();

            store.on('recordChange', data => events.push(data.fields.map(field => field.name)));

            third.set({done: false});

            expect(third.done).toBe(false);
            expect(events).toEqual([['done']])
        })
    }

    for (const autoInitRecords of [true, false]) {
        test(`a later field keeps an earlier held record editable through updateRows (eager=${autoInitRecords})`, () => {
            const store  = create({autoInitRecords, data: [{id: 1, name: 'Alpha'}, {id: 2, name: 'Beta'}]}),
                  held   = store.getAt(0),
                  events = [];

            store.add({id: 3, name: 'Gamma', done: true});
            store.on('recordChange', data => events.push([data.record.id, data.fields.map(field => field.name)]));

            expect(store.updateRows([{key: 1, values: {name: 'updated'}}])).toEqual({errors: [], missing: []});

            expect(store.get(1)).toBe(held);
            expect(held.name).toBe('updated');
            expect(store.getAt(1).name, 'row 2 stays the untouched control').toBe('Beta');
            expect(events).toEqual([[1, ['name']]])
        })
    }

    test('sorters and filters work on an inferred field', () => {
        const store = create({
            data   : [{id: 1, name: 'B', score: 2}, {id: 2, name: 'A', score: 1}, {id: 3, name: 'C', score: 3}],
            sorters: [{property: 'score', direction: 'DESC'}],
            filters: [{property: 'score', operator: '>', value: 1}]
        });

        expect(store.items.map(item => item.name)).toEqual(['C', 'B'])
    });

    test('a store with declared fields ignores an extra key', () => {
        const store = create({
            model: {module: Model, fields: [{name: 'id'}, {name: 'name'}]},
            data : [{id: 1, name: 'Alpha', extra: 'ignored'}]
        });

        expect(store.model.fields).toEqual([{name: 'id'}, {name: 'name'}]);
        expect(store.getAt(0).extra).toBeUndefined();
        expect(store.getAt(0).toJSON()).toEqual({id: 1, name: 'Alpha'})
    });

    test('two stores sharing a field-less model do not mix their inferred fields', () => {
        const shared = Neo.create(Model),
              first  = create({model: shared, data: [{id: 1, alpha: 'a'}]}),
              second = create({model: shared, data: [{id: 1, beta: 'b'}]});

        owned.push(shared);

        expect(first.model).not.toBe(second.model);
        expect(first.model.fields.map(field => field.name)).toEqual(['id', 'alpha']);
        expect(second.model.fields.map(field => field.name)).toEqual(['id', 'beta']);
        expect(shared.fields).toBeNull()
    });

    for (const autoInitRecords of [true, false]) {
        test(`an unedited JSON round trip keeps inferring later keys (eager=${autoInitRecords})`, async () => {
            const original = create({autoInitRecords, data: [{id: 1, name: 'Alpha'}, {id: 2, name: 'Beta'}]});
            await original.ready();

            const missing = [],
                  saved   = JSON.stringify(original.toConfig({missing})),
                  copy    = create(JSON.parse(saved));
            await copy.ready();

            expect(missing).toEqual([]);
            expect(JSON.parse(saved).model).toBeUndefined();

            for (const store of [original, copy]) {
                store.add({id: 3, name: 'Gamma', done: true});

                const third  = store.get(3),
                      events = [];

                store.on('recordChange', data => events.push(data.fields.map(field => field.name)));

                expect(third.done).toBe(true);
                expect(third.toJSON()).toEqual({id: 3, name: 'Gamma', done: true});

                third.set({done: false});

                expect(third.done).toBe(false);
                expect(events).toEqual([['done']])
            }
        })
    }

    for (const autoInitRecords of [true, false]) {
        test(`an already-inferred model passed to another store stays independent (eager=${autoInitRecords})`, async () => {
            const original = create({autoInitRecords, data: [{id: 1, name: 'Alpha'}, {id: 2, name: 'Beta'}]});
            await original.ready();

            const first  = original.get(1),
                  other  = create({autoInitRecords, model: original.model, data: [{id: 7, tag: 1}]}),
                  events = [];

            await other.ready();

            original.on('recordChange', ({record}) => events.push(['original', record.id]));
            other.on('recordChange', ({record}) => events.push(['other', record.id]));

            first.set({name: 'Edited'});

            expect(original.model).not.toBe(other.model);
            expect(original.model.fields.map(field => field.name)).toEqual(['id', 'name']);
            expect(other.model.fields.map(field => field.name)).toEqual(['id', 'tag']);
            expect(events).toEqual([['original', 1]])
        })
    }

    test('list.Base, tree.List, grid.Container and table.Container show the texts of a store without a model', async () => {
        const list = Neo.create(List, {
            appName: 'StoreInferredFieldsTest',
            store  : {data: [{id: 1, name: 'Alpha'}, {id: 2, name: 'Beta'}]}
        });
        owned.push(list);

        expect(list.vdom.cn.map(item => item.html)).toEqual(['Alpha', 'Beta']);

        const tree = Neo.create(TreeList, {
            appName: 'StoreInferredFieldsTest',
            store  : {data: [
                {id: 'root',  name: 'Root',  parentId: null,   isLeaf: false, collapsed: false},
                {id: 'child', name: 'Child', parentId: 'root', isLeaf: true}
            ]}
        });
        owned.push(tree);
        await tree.initVnode();

        expect(tree.getVdomChild(tree.getItemId('root')).cn[0].html).toBe('Root');
        expect(tree.getVdomChild(tree.getItemId('child')).cn[0].html).toBe('Child');

        const grid = Neo.create(GridContainer, {
            appName  : 'StoreInferredFieldsTest',
            height   : 200,
            width    : 600,
            rowHeight: 40,
            store    : {data: [{id: 1, name: 'Alpha'}, {id: 2, name: 'Beta'}]},
            columns  : [{dataField: 'name', text: 'Name', width: 150}]
        });
        owned.push(grid);
        await grid.initVnode();
        grid.mounted = true;
        grid.body.columnPositions.clear();
        grid.body.columnPositions.add([{dataField: 'name', width: 150, x: 0}]);
        grid.body.containerWidth  = 600;
        grid.view.availableHeight = 160;
        await grid.timeout(50);

        expect(grid.body.items.map(row => row.vdom.cn.find(cell => cell.data?.field === 'name')?.html)).toEqual(['Alpha', 'Beta']);

        const table = Neo.create(TableContainer, {
            appName: 'StoreInferredFieldsTest',
            store  : {data: [{id: 1, name: 'Alpha'}, {id: 2, name: 'Beta'}]},
            columns: [{dataField: 'name', text: 'Name'}]
        });
        owned.push(table);
        await Promise.resolve();
        table.body.createViewData();

        expect(table.body.vdom.cn.map(row => row.cn[0].html)).toEqual(['Alpha', 'Beta'])
    })
});
