import {setup} from '../../../setup.mjs';

const appName = 'ComboBoxSharedStoreTest';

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
import Component          from '../../../../../src/component/Base.mjs';
import Chip               from '../../../../../src/form/field/Chip.mjs';
import ComboBox           from '../../../../../src/form/field/ComboBox.mjs';
import CountryField       from '../../../../../src/form/field/Country.mjs';
import Store              from '../../../../../src/data/Store.mjs';
import Model              from '../../../../../src/data/Model.mjs';
import StateProvider      from '../../../../../src/state/Provider.mjs';

class CountryModel extends Model {
    static config = {
        className: 'Test.Unit.Combo.SharedStore.CountryModel',
        fields   : [{name: 'code', type: 'String'}, {name: 'name', type: 'String'}]
    }
}

Neo.setupClass(CountryModel);

class NumericModel extends Model {
    static config = {
        className: 'Test.Unit.Combo.SharedStore.NumericModel',
        fields   : [
            {name: 'code', type: 'Integer'},
            {name: 'name', type: 'String'},
            {name: 'score', type: 'Integer'},
            {name: 'detail', type: 'Object', fields: [{name: 'city', type: 'String'}]}
        ]
    }

    /**
     * @summary Proves a private schema retains the source Model's lookup specialization.
     * @param {String} name
     * @returns {Object|null}
     */
    getField(name) {
        return super.getField(name.toLowerCase())
    }
}

Neo.setupClass(NumericModel);

const COUNTRIES = [{code: 'de', name: 'Germany'}, {code: 'fr', name: 'France'}, {code: 'it', name: 'Italy'}];

/**
 * @summary An app-level store other readers also use, loaded before any field sees it.
 * @returns {Neo.data.Store}
 */
const sharedStore = () => Neo.create(Store, {autoInitRecords: true, keyProperty: 'code', model: CountryModel, data: COUNTRIES});

/**
 * @summary A field the way a provider binding delivers its store: created with a pending `bind.store`
 * and a raw value, handed the already-loaded store afterwards.
 * @param {Neo.data.Store} store
 * @returns {Promise<Neo.form.field.ComboBox>}
 */
async function boundCombo(store) {
    const combo = Neo.create(ComboBox, {
        appName,
        bind        : {store: 'stores.countries'},
        displayField: 'name',
        valueField  : 'code',
        value       : 'de'
    });

    await combo.initVnode();
    combo.mounted = true;
    combo.store   = store;

    return combo
}

/**
 * @summary A CountryField the way a grid editor builds one: its class-default store in place, a raw value, and a
 * `bind.store` its parent's provider resolves as construction ends, after the value was applied.
 * @param {Neo.data.Store} store
 * @param {String} value
 * @returns {{field: Neo.form.field.Country, parent: Neo.component.Base}}
 */
function providedCountryField(store, value) {
    const parent = Neo.create(Component, {appName, stateProvider: {stores: {countries: store}}}),
          field  = Neo.create(CountryField, {
              appName,
              bind          : {store: 'stores.countries'},
              forceSelection: true,
              parentId      : parent.id,
              value,
              valueField    : 'code'
          });

    return {field, parent}
}

test.describe('Neo.form.field.ComboBox on a store it does not own', () => {
    for (const binding of ['passed', 'bound']) {
        test(`${binding} store keeps record notifications and private schema lifetime`, async () => {
            const store = sharedStore(), sourceModel = store.model, events = [];
            let combo, viewModel;
            store.on('recordChange', data => events.push(data.record.name));
            try {
                store.get('de').name = 'Before field';
                combo = binding === 'bound' ? await boundCombo(store) : Neo.create(ComboBox, {
                    appName, store, displayField: 'name', valueField: 'code'
                });
                await combo.ready();
                viewModel = combo.listStore.model;
                store.get('de').name = 'During field';
                store.add({code: 'es', name: 'Spain'});
                expect(combo.listStore.get('es')).toBe(store.get('es'));
                store.get('es').name = 'New record edit';
                expect(events).toEqual(['Before field', 'During field', 'New record edit']);
                expect(sourceModel.storeId).toBe(store.id);
                expect(viewModel).not.toBe(sourceModel);
                combo.destroy();
                expect(viewModel.isDestroyed).toBe(true);
                expect(Neo.get(viewModel.id)).toBeFalsy();
                expect(sourceModel.isDestroyed).not.toBe(true);
                store.get('de').name = 'After field';
                expect(events).toEqual(['Before field', 'During field', 'New record edit', 'After field'])
            } finally {
                combo?.destroy();
                store.destroy()
            }
        })
    }

    test('a raw value resolves to its record once an already-loaded bound store arrives', async () => {
        const store = sharedStore(),
              combo = await boundCombo(store);

        expect(Neo.isRecord(combo.value), 'the value is the record, not the raw key').toBe(true);
        expect(combo.value.name).toBe('Germany');

        combo.destroy();
        store.destroy()
    });

    test('private schema preserves live fields, subclass behavior and numeric picker keys', async () => {
        const store = Neo.create(Store, {
            keyProperty: 'code', model: NumericModel,
            data       : [{code: 7, name: 'Alpha', score: 3, detail: {city: 'Berlin'}}]
        }), sourceModel = store.model;
        sourceModel.fields = [...sourceModel.fields, {
            name: 'twice', type: 'Integer', depends: ['score'], calculate: data => data.score * 2
        }];
        sourceModel.keyProperty = 'code';
        sourceModel.trackModifiedFields = true;
        const combo = Neo.create(ComboBox, {
            appName, store, displayField: 'name', valueField: 'code', listConfig: {useInternalId: false}
        });
        try {
            await combo.ready();
            const view = combo.listStore, model = view.model,
                list   = combo.createPickerComponent(),
                key    = list.getItemRecordId(list.getItemId(store.get(7)));
            expect(key).toBe(7);
            expect(view.get(key)).toBe(store.get(7));
            expect(model).toBeInstanceOf(NumericModel);
            expect(model).not.toBe(sourceModel);
            expect(model.fields).not.toBe(sourceModel.fields);
            expect(model.getField('DETAIL.CITY')).toEqual(sourceModel.getField('detail.city'));
            expect(model.getField('detail.city')).not.toBe(sourceModel.getField('detail.city'));
            expect(model.getField('TWICE').calculate).toBe(sourceModel.getField('twice').calculate);
            expect(model.keyProperty).toBe('code');
            expect(model.trackModifiedFields).toBe(true);
            expect(model.hasNestedFields).toBe(true);
            expect(view.resolveField({score: 5}, 'twice')).toBe(10);
            const models = new Set([model, view.allItems.model]);
            combo.destroy();
            models.forEach(owned => expect(owned.isDestroyed).toBe(true));
            expect(sourceModel.isDestroyed).not.toBe(true)
        } finally {
            combo.destroy();
            store.destroy()
        }
    });

    test('multiple fields and a store swap preserve both sources and retire only private Models', async () => {
        const first     = sharedStore(), second = sharedStore(),
            firstEvents = [], secondEvents = [],
            a           = await boundCombo(first), b = await boundCombo(first),
            aModel      = a.listStore.model, bModel = b.listStore.model;
        first.on('recordChange', data => firstEvents.push(data.record.name));
        second.on('recordChange', data => secondEvents.push(data.record.name));
        try {
            first.get('de').name = 'Both fields';
            a.destroy();
            expect(aModel.isDestroyed).toBe(true);
            expect(bModel.isDestroyed).not.toBe(true);
            first.get('de').name = 'One field';
            b.store = second;
            expect(bModel.isDestroyed).toBe(true);
            const replacementModel = b.listStore.model;
            first.get('de').name = 'Detached source';
            second.get('de').name = 'Replacement source';
            b.destroy();
            expect(replacementModel.isDestroyed).toBe(true);
            second.get('de').name = 'After replacement field';
            expect(firstEvents).toEqual(['Both fields', 'One field', 'Detached source']);
            expect(secondEvents).toEqual(['Replacement source', 'After replacement field']);
            expect(first.model.storeId).toBe(first.id);
            expect(second.model.storeId).toBe(second.id)
        } finally {
            a.destroy();
            b.destroy();
            first.destroy();
            second.destroy()
        }
    });

    test('an open picker repaints a source record edit, but never one its view does not hold', async () => {
        const store    = sharedStore(),
              second   = sharedStore(),
              combo    = await boundCombo(store),
              listText = () => JSON.stringify(combo.list.vdom.cn);

        try {
            combo.getPicker();
            expect(listText(), 'positive control: the list renders the record').toContain('Germany');

            store.get('de').name = 'Deutschland';
            expect(listText()).toContain('Deutschland');
            expect(listText()).not.toContain('Germany');

            combo.doFilter('Fra');
            store.get('de').name = 'Germany';
            expect(listText(), 'a record the typing excludes is not forwarded').not.toContain('Germany');

            combo.store = second;
            combo.doFilter('');
            expect(() => {store.get('fr').name = 'Frankreich'}).not.toThrow();
            expect(listText(), 'the retired store\'s edit never reaches the new view').not.toContain('Frankreich');

            second.get('fr').name = 'Francia';
            expect(listText(), 'the new store\'s edits do').toContain('Francia')
        } finally {
            combo.destroy();
            store.destroy();
            second.destroy()
        }
    });

    test('typing narrows only the field\'s view: every other reader keeps every record', async () => {
        const store = sharedStore(),
              combo = await boundCombo(store);

        combo.doFilter('Ger');

        expect(combo.listStore.getCount(), 'the list shows the match').toBe(1);
        expect(store.getCount(), 'the owner\'s store is not filtered').toBe(3);
        expect(store.get('fr')?.name, 'a record the typing excludes is still there for other readers').toBe('France');
        expect(store.filters.length).toBe(0);

        combo.destroy();
        store.destroy()
    });

    test('destroying a field whose picker opened leaves the owner\'s store alive and as it found it', async () => {
        const store       = sharedStore(),
              combo       = await boundCombo(store),
              {listStore} = combo;

        combo.getPicker();
        combo.doFilter('Ger');
        combo.destroy();

        expect(store.isDestroyed, 'the owner\'s store survives the field').not.toBe(true);
        expect(store.getCount()).toBe(3);
        expect(store.filters.length).toBe(0);
        expect(listStore.isDestroyed, 'the field\'s own view goes with it').toBe(true);

        store.destroy()
    });

    test('a store swap retires only what the field owned: the old view, never the old owner\'s store', async () => {
        const first  = sharedStore(),
              second = sharedStore(),
              combo  = await boundCombo(first),
              view   = combo.listStore;

        combo.getPicker();
        combo.store = second;

        expect(first.isDestroyed).not.toBe(true);
        expect(view.isDestroyed).toBe(true);
        expect(combo.list.store, 'the list shows the new view').toBe(combo.listStore);
        expect(combo.listStore).not.toBe(second);

        combo.destroy();
        first.destroy();
        second.destroy()
    });
});

test.describe('Neo.form.field.ComboBox bound to a store while it holds a class-default one', () => {
    test('a value the default store lacks resolves against the store the binding delivers', () => {
        const store           = Neo.create(Store, {autoInitRecords: true, keyProperty: 'code', model: CountryModel, data: [{code: 'US', name: 'United States'}]}),
              {field, parent} = providedCountryField(store, 'US');

        expect(field.store).toBe(store);
        expect(field.value, 'the default store only knows `us`').toBe(store.get('US'));
        expect(field.inputValue).toBe('United States');

        field.destroy();
        parent.destroy();
        store.destroy()
    });

    test('a value the default store holds ends as the bound store\'s record, not the discarded one\'s', () => {
        const store           = sharedStore(),
              {field, parent} = providedCountryField(store, 'de');

        expect(field.value).toBe(store.get('de'));
        expect(field.inputValue).toBe('Germany');

        field.destroy();
        parent.destroy();
        store.destroy()
    });
});

test.describe('Neo.form.field.ComboBox on a store it created', () => {
    test('shows and destroys its own store, whether or not the picker ever opened', async () => {
        for (const openPicker of [false, true]) {
            const combo = Neo.create(ComboBox, {appName, displayField: 'name', valueField: 'code', store: {model: CountryModel, data: COUNTRIES}});

            await combo.initVnode();
            combo.mounted = true;
            openPicker && combo.getPicker();

            const {store} = combo;

            expect(combo.listStore, 'no view over a store the field owns').toBe(store);

            combo.destroy();
            expect(store.isDestroyed, `destroyed with the field (picker opened: ${openPicker})`).toBe(true)
        }
    });
});

test.describe('Neo.form.field.Chip, which inherits what a ComboBox owns', () => {
    for (const kind of ['owned', 'borrowed', 'externally filtered borrowed']) {
        test(`selecting clears the picker filter for the ${kind} store`, async () => {
            const store = kind === 'owned' ? null : sharedStore();
            if (kind === 'externally filtered borrowed') {
                store.filters = [{property: 'name', operator: '!==', value: 'Italy'}]
            }

            const chip = Neo.create(Chip, {
                appName, displayField: 'name', valueField: 'code',
                store: store || {model: CountryModel, data: COUNTRIES, keyProperty: 'code'}
            });

            try {
                const count = chip.listStore.getCount();
                chip.doFilter('Ger');
                expect(chip.listStore.getCount()).toBe(1);

                const record = chip.store.get('de');
                await chip.onListItemSelectionChange({selection: [record]});

                expect(chip.getSubmitValue()).toEqual(['de']);
                expect(chip.listStore.getFilter('name', null).value).toBeNull();
                expect(chip.listStore.getCount()).toBe(count);
                if (kind === 'externally filtered borrowed') {
                    expect(store.getFilter('name', null).value).toBe('Italy');
                    expect(store.getCount()).toBe(2)
                }
            } finally {
                chip.destroy();
                store?.destroy()
            }
        })
    }

    test('destroying a Chip handed a store leaves that store alive', () => {
        const store = sharedStore(),
              chip  = Neo.create(Chip, {appName, displayField: 'name', store, valueField: 'code'}),
              model = chip.listStore.model, events = [];

        store.on('recordChange', data => events.push(data.record.name));
        store.get('de').name = 'During Chip';

        expect(chip.store, 'the field reads the handed instance').toBe(store);

        chip.destroy();

        expect(store.isDestroyed, 'the handed store survives the field').not.toBe(true);
        expect(store.getCount()).toBe(3);
        expect(model.isDestroyed).toBe(true);
        store.get('de').name = 'After Chip';
        expect(events).toEqual(['During Chip', 'After Chip']);

        store.destroy()
    });

    test('destroying a Chip takes down the store it built', () => {
        const chip    = Neo.create(Chip, {appName, displayField: 'name', valueField: 'code', store: {model: CountryModel, data: COUNTRIES}}),
              {store} = chip;

        chip.destroy();

        expect(store.isDestroyed, 'the store the field built goes with it').toBe(true)
    });
});
