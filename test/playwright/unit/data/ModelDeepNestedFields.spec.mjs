/**
 * @file test/playwright/unit/data/ModelDeepNestedFields.spec.mjs
 * @summary Nested fields three and four levels deep register under their full dotted path in `fieldsMap` and
 * `calculatedFieldsMap`, the path `RecordFactory#createField` defines their accessors on. `Model#updateFieldsMap`
 * used to recurse with only the parent's own name as the prefix, so `user.address.city` became `address.city`.
 *
 * @see Neo.data.Model#updateFieldsMap
 * @see https://github.com/neomjs/neo/issues/22968
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'ModelDeepNestedFieldsTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import Store          from '../../../../src/data/Store.mjs';

test.describe('Model nested fields three and more levels deep (#22968)', () => {
    let owned;

    test.beforeEach(() => owned = []);
    test.afterEach(() => owned.reverse().forEach(instance => instance.destroy()));

    const fields = () => [
        {name: 'id', type: 'Integer'},
        {name: 'user', fields: [
            {name: 'name', type: 'String'},
            {name: 'address', fields: [
                {name: 'city',  type: 'String', defaultValue: 'Berlin'},
                {name: 'zip',   type: 'String', convert: value => String(value).padStart(5, '0')},
                {name: 'label', calculate: data => `${data.user?.address?.zip} ${data.user?.address?.city}`},
                {name: 'geo', fields: [
                    {name: 'lat', type: 'Number'}
                ]}
            ]}
        ]}
    ];

    const createModel = () => {
        const model = Neo.create(Model, {fields: fields(), trackModifiedFields: true});
        owned.push(model);
        return model
    };

    const createStore = async (config={}) => {
        const store = Neo.create(Store, {
            model: {module: Model, fields: fields(), trackModifiedFields: true},
            data : [{id: 1, user: {name: 'Ada', address: {zip: '10115', geo: {lat: 52.5}}}}],
            ...config
        });
        owned.push(store);
        await store.ready();
        return store
    };

    test('fieldsMap and calculatedFieldsMap key the leaves by their full path', () => {
        const model = createModel();

        for (const path of ['user.name', 'user.address.city', 'user.address.zip', 'user.address.label', 'user.address.geo.lat']) {
            expect(model.fieldsMap.has(path), path).toBe(true);
            expect(model.getField(path)?.name, path).toBe(path.split('.').pop())
        }

        for (const path of ['address.city', 'address.zip', 'geo.lat', 'address.geo.lat']) {
            expect(model.getField(path), path).toBeNull()
        }

        expect([...model.calculatedFieldsMap.keys()]).toEqual(['user.address.label']);
        expect(model.hasNestedFields).toBe(true)
    });

    test('a record gets the default, the converted and the calculated values at the full path', async () => {
        const store  = await createStore({data: [{id: 1}, {id: 2, user: {address: {zip: 99}}}]}),
              bare   = store.get(1),
              record = store.get(2);

        expect(bare.get('user.address.city'), 'the default reaches the nested path when user is absent').toBe('Berlin');
        expect(bare['user.address.city']).toBe('Berlin');
        expect(record.get('user.address.zip')).toBe('00099');
        expect(record['user.address.label']).toBe('00099 Berlin');
        expect(store.get(1).get('address.city'), 'nothing is written at the root').toBeUndefined()
    });

    test('every write form updates the nested value, bumps the version and fires recordChange', async () => {
        const store  = await createStore(),
              record = store.get(1),
              events = [];

        store.on('recordChange', ({fields}) => events.push(fields.map(field => field.name)));

        // a nested object input bumps once per nesting level (as it does for two levels): count increases only
        let   version = record.version;
        const bumped  = () => {
            expect(record.version).toBeGreaterThan(version);
            version = record.version
        };

        record.set({user: {address: {city: 'Hamburg'}}});
        expect(record.get('user.address.city')).toBe('Hamburg');
        bumped();

        record.set({'user.address.city': 'Munich'});
        expect(record.get('user.address.city')).toBe('Munich');
        bumped();

        record['user.address.city'] = 'Cologne';
        expect(record.get('user.address.city')).toBe('Cologne');
        bumped();

        record.set({user: {address: {geo: {lat: 48.1}}}});
        expect(record.get('user.address.geo.lat')).toBe(48.1);
        bumped();

        expect(events).toEqual([
            ['user.address.city', 'user.address.label'],
            ['user.address.city', 'user.address.label'],
            ['user.address.city', 'user.address.label'],
            ['user.address.geo.lat']
        ]);
        expect(record['user.address.label']).toBe('10115 Cologne');
        expect(record.isModifiedField('user.address.city')).toBe(true);
        expect(record.isModifiedField('user.address.zip')).toBe(false)
    });

    test('updateRows writes 3- and 4-level dotted paths to raw rows and to records', async () => {
        for (const autoInitRecords of [false, true]) {
            const store = await createStore({autoInitRecords});

            const result = store.updateRows([{key: 1, values: {'user.address.city': 'Munich', 'user.address.geo.lat': 48.1}}]);

            expect(result, `eager=${autoInitRecords}`).toEqual({errors: [], missing: []});
            expect(store.get(1).get('user.address.city'), `eager=${autoInitRecords}`).toBe('Munich');
            expect(store.get(1).get('user.address.geo.lat'), `eager=${autoInitRecords}`).toBe(48.1);
            expect(store.get(1)['user.address.label'], `eager=${autoInitRecords}`).toBe('10115 Munich')
        }
    });

    test('applyPreparedFields and updateRecords accept deep nested paths', async () => {
        const store  = await createStore(),
              record = store.get(1);

        expect(RecordFactory.applyPreparedFields(store.model, [{record, fields: {'user.address.city': 'Bonn'}}])).toEqual([]);
        expect(record.get('user.address.city')).toBe('Bonn');

        expect(store.updateRecords([{id: 1, user: {address: {city: 'Kiel', geo: {lat: 54.3}}}}])).toEqual({errors: [], missing: []});
        expect(record.get('user.address.city')).toBe('Kiel');
        expect(record.get('user.address.geo.lat')).toBe(54.3)
    });

    test('isModifiedField handles absent nested scopes without crashing or logging false errors (#24758)', async () => {
        const store = await createStore({
                  model: {module: Model, trackModifiedFields: true, fields: [
                      {name: 'id', type: 'Integer'},
                      {name: 'user', fields: [
                          {name: 'name', type: 'String'},
                          {name: 'address', fields: [
                              {name: 'city', type: 'String'}
                          ]}
                      ]}
                  ]},
                  data: [{id: 1}, {id: 2, user: null}]
              }),
              bare   = store.get(1),
              nulled = store.get(2),
              errors = [],
              originalError = console.error;

        console.error = (...args) => errors.push(args);
        try {
            // declared 2-level and 3-level fields on a record without the nested object: unchanged, no crash, no error
            expect(bare.isModifiedField('user.name')).toBe(false);
            expect(bare.isModifiedField('user.address.city')).toBe(false);

            // a null nested scope is treated like an absent one: unchanged, no crash, no false error
            expect(nulled.isModifiedField('user.name')).toBe(false);
            expect(nulled.isModifiedField('user.address.city')).toBe(false);
            expect(errors).toEqual([]);

            // writing a previously absent nested scope marks the field dirty, accepting the baseline clears it
            bare.set({'user.name': 'Ada'});
            expect(bare.isModifiedField('user.name')).toBe(true);
            bare.reset({'user.name': 'Ada'});
            expect(bare.isModifiedField('user.name')).toBe(false);
            expect(bare.isModified).toBe(false);
            expect(errors).toEqual([]);

            // unknown fields still log, without throwing when the scope is absent
            expect(bare.isModifiedField('user.unknown')).toBe(false);
            expect(bare.isModifiedField('unknown')).toBe(false);
            expect(errors.map(([, field]) => field)).toEqual(['user.unknown', 'unknown'])
        } finally {
            console.error = originalError
        }
    })
});
