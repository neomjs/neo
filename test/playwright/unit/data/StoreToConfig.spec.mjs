import {setup} from '../../setup.mjs';

const appName = 'StoreToConfigTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import List            from '../../../../src/list/Base.mjs';
import SearchFilter    from '../../../../src/collection/SearchFilter.mjs';
import Store           from '../../../../src/data/Store.mjs';
import TreeList        from '../../../../src/tree/List.mjs';
import TreeStore       from '../../../../src/data/TreeStore.mjs';
import Xhr             from '../../../../src/data/connection/Xhr.mjs';

const model = {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]};

/**
 * @summary A store of an app. Its model, its sorter and its filter are plain objects that name no class.
 */
class People extends Store {
    static config = {
        className: 'Test.Unit.Data.StoreToConfig.People',
        data     : [{id: 1, name: 'Ann'}, {id: 2, name: 'Col'}, {id: 3, name: 'Bea'}],
        filters  : [{property: 'name', operator: '!==', value: 'Bea'}],
        model    : {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]},
        sorters  : [{direction: 'DESC', property: 'name'}]
    }
}

People = Neo.setupClass(People);

/**
 * @summary A store of an app whose defaults a view can take back.
 */
class Feed extends Store {
    static config = {
        className         : 'Test.Unit.Data.StoreToConfig.Feed',
        pipeline          : {cache: true, connection: {module: Xhr, url: 'feed.json'}},
        valueBandingFields: ['name']
    }
}

Feed = Neo.setupClass(Feed);

const {className} = People.config;

let instances;

/**
 * @summary Creates an instance as an app does with data it has loaded. It gets destroyed after the test.
 * @param {Object} data
 * @param {Object} [config]
 * @returns {Neo.core.Base}
 */
function build(data, config) {
    const instance = Neo.create({...JSON.parse(JSON.stringify(data)), ...config});

    instances.push(instance);

    return instance
}

/**
 * @summary What an instance says, and what it cannot say.
 * @param {Neo.core.Base} instance
 * @returns {Object}
 */
function read(instance) {
    const missing = [], data = instance.toConfig({missing});

    return {data, missing}
}

test.describe('What a store and a list say about themselves', () => {
    test.beforeEach(() => {
        instances = []
    });

    test.afterEach(() => {
        instances.forEach(instance => instance.destroy())
    });

    test('a store that nobody touched says its class', () => {
        [className, 'Neo.data.Store', 'Neo.data.TreeStore'].forEach(className => {
            expect(read(build({className}))).toEqual({data: {className}, missing: []})
        })
    });

    test('rows, a filter and a sorter come back, and the runtime of the store stays out', () => {
        const store = build({className}), names = store => store.items.map(({name}) => name);

        store.filters = [{property: 'name', operator: 'like', value: 'e'}, {className: 'Neo.collection.SearchFilter', fields: ['name'], value: 'be'}];
        store.sorters = [{property: 'id'}];
        store.data    = [{id: 5, name: 'Bea'}, {id: 4, name: 'Bert'}, {id: 6, name: 'Dee'}];

        const {data, missing} = read(store), copy = build(data);

        expect(missing).toEqual([]);
        expect(Object.keys(data).sort()).toEqual(['className', 'data', 'filters', 'sorters']);
        expect(data.filters[1]).toEqual({className: 'Neo.collection.SearchFilter', fields: ['name'], value: 'be'});
        expect(copy.filters[1]).toBeInstanceOf(SearchFilter);
        expect(names(store)).toEqual(['Bert', 'Bea']);
        expect(names(copy)).toEqual(names(store));
        expect(copy.toConfig()).toEqual(data)
    });

    ['Neo.collection.Base', 'Neo.data.Store', 'Neo.data.TreeStore'].forEach(className => {
        test(`a new row in a reopened ${className} gets an id that no other row has`, () => {
            const
                rows   = {[className === 'Neo.collection.Base' ? 'items' : 'data']: [{name: 'Ann'}]},
                first  = build({className, ...rows, ...className !== 'Neo.collection.Base' && {model}}),
                second = build(first.toConfig());

            second.add({name: 'Bea'});
            expect(second.items.map(({name}) => name)).toEqual(['Ann', 'Bea']);
            expect(new Set(second.items.map(item => second.getKey(item))).size).toBe(2)
        })
    });

    test('value bands are said by whoever passed them in, not by the grid that writes them', () => {
        const [own, written] = [{className, valueBandingFields: ['name']}, {className}].map(data => build(data));

        written.valueBandingFields = ['name'];
        expect([own, written].map(store => store.toConfig())).toEqual([{className, valueBandingFields: ['name']}, {className}])
    });

    test('a url brings its pipeline along, and a pipeline of its own is said', async () => {
        const
            pipeline = {cache: true, connection: {className: 'Neo.data.connection.Xhr', url: 'people.json'}},
            remote   = build({className: 'Neo.data.Store', model, url: 'people.json'}),
            own      = build({className: 'Neo.data.Store', model, pipeline}),
            expected = {className: 'Neo.data.Store', model: {className: 'Neo.data.Model', ...model}};

        await expect.poll(() => remote.pipeline?.connection).toBeInstanceOf(Xhr);

        expect(read(remote)).toEqual({data: {...expected, url: 'people.json'}, missing: []});
        expect(read(own)).toEqual({data: {...expected, pipeline: {className: 'Neo.data.Pipeline', ...pipeline}}, missing: []})
    });

    [null, {connection: {className: 'Neo.data.connection.Xhr', url: 'people.json'}}].forEach(pipeline => {
        test(`a reopened store still loads from its url and not from the pipeline of its class, pipeline: ${JSON.stringify(pipeline)}`, async () => {
            const
                {className} = Feed.config,
                data        = {className, pipeline: null, url: 'people.json', valueBandingFields: null},
                load        = async store => {
                    await expect.poll(() => store.pipeline?.connection.url).toBe('people.json');
                    expect(store.pipeline.cache).toBe(false);

                    return read(store)
                },
                saved       = await load(build({...data, pipeline}));

            instances.pop().destroy();

            expect(saved).toEqual({data, missing: []});
            expect(await load(build(saved.data))).toEqual(saved)
        })
    });

    [
        {name: 'Neo.list.Base', selectionModel: 'Neo.selection.ListModel', store: {className}},
        {name: 'Neo.tree.List', selectionModel: 'Neo.selection.TreeModel', store: {className: 'Neo.data.TreeStore', model: {className: 'Neo.data.Model', ...model}}}
    ].forEach(({name, selectionModel, store}) => {
        test(`${name} says its selection model once somebody has changed it`, () => {
            const data = {className: name, store}, list = build(data, {appName});

            expect(read(list)).toEqual({data, missing: []});

            list.selectionModel.singleSelect = false;
            expect(read(list)).toEqual({data: {...data, selectionModel: {className: selectionModel, singleSelect: false}}, missing: []});
            expect(build(list.toConfig(), {appName}).selectionModel.singleSelect).toBe(false)
        })
    });

    test('a selection model that somebody names is said, also when the list would take the same one', () => {
        const list = build({className: 'Neo.list.Base', selectionModel: 'Neo.selection.ListModel'}, {appName});

        expect(list.selectionModel.className).toBe('Neo.selection.ListModel');
        expect(read(list)).toEqual({
            data   : {className: 'Neo.list.Base', selectionModel: {className: 'Neo.selection.ListModel'}},
            missing: []
        })
    })
});
