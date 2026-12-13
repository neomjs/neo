import {setup} from '../../../setup.mjs';

const appName = 'ComboBoxParkedValueTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../../src/manager/Instance.mjs';
import ComponentManager   from '../../../../../src/manager/Component.mjs';
import VdomHelper         from '../../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import ComboBox           from '../../../../../src/form/field/ComboBox.mjs';
import Model              from '../../../../../src/data/Model.mjs';
import Store              from '../../../../../src/data/Store.mjs';

class ParkedValueModel extends Model {
    static config = {
        className: 'Test.Unit.Form.Field.ComboBoxParkedValue.Model',
        fields   : [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}, {name: 'code'}]
    }
}

ParkedValueModel = Neo.setupClass(ParkedValueModel);

const records = [{id: 1, name: 'One'}, {id: 2, name: 'Two'}];

/**
 * @summary A ComboBox value set before its store holds records resolves when the records arrive, and the parked
 * key never replays over the user's later choice.
 */
test.describe('Neo.form.field.ComboBox: a value set before its records (#22844)', () => {
    const instances = [];

    async function createCombo(config) {
        const combo = Neo.create(ComboBox, {appName, displayField: 'name', valueField: 'id', ...config});

        instances.push(combo);
        await combo.initVnode();
        combo.mounted = true;

        return combo
    }

    function createStore(config={}) {
        const store = Neo.create(Store, {model: ParkedValueModel, ...config});

        instances.push(store);

        return store
    }

    test.afterEach(() => instances.splice(0).reverse().forEach(instance => instance.destroy()));

    test('a cell opens by its typed code, but an ordinary assignment still uses the Store key', async () => {
        const store = createStore({data: [
            {id: 7, name: 'Free', code: 0},
            {id: 0, name: 'Gold', code: 4},
            {id: 8, name: 'Text', code: '0'},
            {id: 9, name: 'Off', code: false},
            {id: 10, name: 'Blank', code: ''}
        ]});

        for (const [value, id] of [[0, 7], ['0', 8], [false, 9], ['', 10]]) {
            const combo = await createCombo({initialValueIsSubmitValue: true, store, value, valueField: 'code'});

            expect(combo.value).toBe(store.get(id));
            expect(combo.getSubmitValue()).toBe(value);
            expect(combo.isDirty).toBe(false);

            combo.value = 0;
            expect(combo.value).toBe(store.get(0));
            expect(combo.isDirty).toBe(true)
        }

        const field = await createCombo({store, value: 0, valueField: 'code'});

        expect(field.value).toBe(store.get(0))
    });

    test('a saved code can resolve outside the visible filter without changing it', async () => {
        const store = createStore({data: [{id: 7, name: 'Free', code: 2}, {id: 2, name: 'Gold', code: 4}]}),
              free  = store.get(7);

        store.filters = [{property: 'id', value: 2}];

        const combo = await createCombo({initialValueIsSubmitValue: true, store, value: 2, valueField: 'code'});

        expect(combo.value).toBe(free);
        expect(combo.isDirty).toBe(false);
        expect(store.count).toBe(1);
        expect(store.getAt(0).name).toBe('Gold')
    });

    test('a Store bound after construction accepts the saved value without firing a change', async () => {
        for (const keyProperty of ['code', 'id']) {
            const store = createStore({keyProperty, data: [{id: 7, name: 'Free', code: 2}, {id: 2, name: 'Gold', code: 4}]}),
                  combo = await createCombo({bind: {store: 'stores.plans'}, initialValueIsSubmitValue: true, value: 2, valueField: 'code'}),
                  edits = [];

            combo.on('change', ({value}) => edits.push(value));
            expect(combo.isDirty).toBe(false);
            combo.store = store;
            expect(combo.value?.id).toBe(7);
            expect(combo.isDirty).toBe(false);
            expect(edits).toEqual([])
        }
    });

    test('an unresolved code stays clean and cannot replay over a later pick', async () => {
        const store  = createStore(),
              config = {initialValueIsSubmitValue: true, store, value: 2, valueField: 'code'},
              first  = await createCombo({...config}),
              second = await createCombo({...config}),
              third  = await createCombo({...config});

        expect(first.isDirty).toBe(false);
        store.data = [{id: 2, name: 'Gold', code: 4}];
        expect(first.value).toBeNull();
        expect(first.isDirty).toBe(false);
        second.value = store.get(2);
        third.inputValue = 'Go';
        store.add({id: 7, name: 'Free', code: 2});

        expect(first.value).toBe(store.get(7));
        expect(first.isDirty).toBe(false);
        expect(second.value).toBe(store.get(2));
        expect(second.isDirty).toBe(true);
        expect(third.value).toBeNull();
        expect(third.inputValue).toBe('Go')
    });

    for (const fill of ['data', 'add']) {
        test(`resolves on a ${fill} fill`, async () => {
            const store = createStore(),
                  combo = await createCombo({store, value: 1});

            expect(combo.value).toBe(null);

            if (fill === 'data') {
                store.data = records
            } else {
                store.add(records)
            }

            expect(combo.value?.id).toBe(1)
        })
    }

    test('keeps the user\'s pick across a later add and a later sort', async () => {
        const store = createStore(),
              combo = await createCombo({store, value: 1});

        store.data  = records;
        combo.value = store.get(2);

        store.add({id: 3, name: 'Three'});
        expect(combo.value?.id).toBe(2);

        store.sort({property: 'name', direction: 'DESC'});
        expect(combo.value?.id).toBe(2)
    });

    test('a pick supersedes a key the first fill missed', async () => {
        const store = createStore(),
              combo = await createCombo({store, value: 1});

        store.data = [{...records[1]}];
        expect(combo.value).toBe(null);

        combo.value = store.get(2);
        store.add({...records[0]});
        expect(combo.value?.id).toBe(2)
    });

    test('a key the first fill missed resolves on a later fill', async () => {
        const store = createStore(),
              combo = await createCombo({store, value: 1});

        store.data = [{...records[1]}];
        expect(combo.value).toBe(null);

        store.add({...records[0]});
        expect(combo.value?.id).toBe(1)
    });

    test('clearing the field supersedes a parked key', async () => {
        const store = createStore(),
              combo = await createCombo({store, value: 1});

        store.data  = [{...records[1]}];
        combo.value = null;

        store.add({...records[0]});
        expect(combo.value).toBe(null)
    });

    test('resolves at construction over a sourceId view of a loaded store', async () => {
        const source = createStore({data: records}),
              combo  = await createCombo({store: {module: Store, model: ParkedValueModel, sourceId: source.id}, value: 2});

        expect(combo.value?.id).toBe(2)
    })
});
