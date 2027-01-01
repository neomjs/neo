
import {setup} from '../../setup.mjs';

const appName = 'RecordFactoryTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import Model           from '../../../../src/data/Model.mjs';
import Store           from '../../../../src/data/Store.mjs';
import RecordFactory   from '../../../../src/data/RecordFactory.mjs';

/**
 * @summary Covers native field parsing, versioning, prepared write admission and commit-time publication.
 */
test.describe('Neo.data.RecordFactory', () => {
    let model;

    test.beforeEach(() => {
        model = Neo.create(Model, {
            fields: [
                {name: 'id',   type: 'String'},
                {name: 'name', type: 'String'},
                {name: 'age',  type: 'Integer'}
            ]
        });
    });

    test('Record version starts at 1 with initial data', () => {
        const record = RecordFactory.createRecord(model, {
            id  : '1',
            name: 'John'
        });

        expect(record.version).toBe(1);
    });

    test('reset() restores the latest baseline in one recordChange', () => {
        const store = Neo.create(Store, {
            model: {trackModifiedFields: true, fields: [{name: 'id'}, {name: 'name'}, {name: 'age'}]},
            data : [{id: 1, name: 'Ada', age: 30}]
        });

        try {
            const record  = store.get(1),
                  changes = [];

            record.reset({age: 31});
            record.set({name: 'Grace', age: 32});
            const version = record.version;

            store.on('recordChange', ({fields}) => changes.push(fields));
            record.reset();

            expect(record.toJSON()).toEqual({id: 1, name: 'Ada', age: 31});
            expect(record.isModified).toBe(false);
            expect(record.version).toBe(version + 1);
            expect(changes).toEqual([[
                {name: 'name', oldValue: 'Grace', value: 'Ada'},
                {name: 'age', oldValue: 32, value: 31}
            ]]);
        } finally {
            store.destroy()
        }
    });

    test('reset() restores an already converted value without calling convert again', () => {
        let   calls   = 0;
        const tracked = Neo.create(Model, {
            trackModifiedFields: true,
            fields             : [{name: 'amount', convert: value => {
                calls++;
                return value * 100
            }}]
        });

        try {
            const record = RecordFactory.createRecord(tracked, {amount: 2});

            record.amount = 3;
            expect(record.amount).toBe(300);
            calls = 0;
            record.reset();

            expect(calls).toBe(0);
            expect(record.amount).toBe(200);
            expect(record.isModified).toBe(false);
        } finally {
            tracked.destroy()
        }
    });

    test('reset() removes fields and nested scopes absent from the original data', () => {
        const tracked = Neo.create(Model, {
            trackModifiedFields: true,
            fields             : [{name: 'name'}, {name: 'details', fields: [{name: 'city'}]}]
        });

        try {
            const record = RecordFactory.createRecord(tracked, {});

            record.set({name: 'Ada', 'details.city': 'London'});
            expect(record.isModified).toBe(true);
            record.reset();

            expect(record.name).toBeUndefined();
            expect(record['details.city']).toBeUndefined();
            expect(record.toJSON()).toStrictEqual({});
            expect(record.isModified).toBe(false);
        } finally {
            tracked.destroy()
        }
    });

    test('reset() requires tracking while reset(fields) still accepts values without it', () => {
        const record = RecordFactory.createRecord(model, {name: 'Ada'});

        expect(() => record.reset()).toThrow(/trackModifiedFields/);
        record.reset({name: 'Grace'});
        expect(record.name).toBe('Grace');
    });

    test('accepts tracked values without publishing business changes for baseline-only resets', () => {
        const initial = {id: 'a', name: 'Alpha', amount: 2, other: 3, details: {city: 'Berlin'}},
              store   = Neo.create(Store, {
                  model: {trackModifiedFields: true, fields: [
                      {name: 'id'}, {name: 'name', minLength: 2}, {name: 'amount', type: 'Integer'}, {name: 'other', type: 'Integer'},
                      {name: 'details', fields: [{name: 'city'}]},
                      {name: 'double', calculate: data => 2 * data.amount},
                      {name: 'total', calculate: data => data.amount + data.other}
                  ]},
                  data: [initial]
              }),
              record = store.get('a'),
              baselineChanges = [],
              storeChanges = [],
              observed = [],
              dirty = (...fields) => fields.map(field => record.isModifiedField(field));

        store.on('recordBaselineChange', ({record, valueChanged}) => baselineChanges.push([record, valueChanged]));
        store.on('recordChange', ({fields}) => storeChanges.push(fields.map(field => field.name)));
        const stop = RecordFactory.observeRecord(record, ({fields}) => observed.push(fields.map(field => field.name)));

        try {
            record.set({name: 'Beta', amount: 4, other: 7, details: {city: 'Bonn'}});
            storeChanges.length = observed.length = 0;
            const version = record.version,
                  epoch   = RecordFactory.getWriteEpoch(record);

            record.reset({amount: '4', details: {city: 'Bonn'}});
            expect(dirty('amount', 'details.city', 'double', 'name', 'other', 'total')).toEqual([false, false, false, true, true, true]);
            expect(record.version).toBeGreaterThan(version);
            expect(RecordFactory.getWriteEpoch(record)).toBe(epoch);
            expect(baselineChanges).toEqual([[record, false]]);
            expect(storeChanges).toEqual([]);
            expect(observed).toEqual([]);

            record.reset({name: 'X'});
            expect(record.name).toBe('Beta');
            expect(record.isModifiedField('name')).toBe(true);
            expect(baselineChanges).toHaveLength(1);
            expect(storeChanges).toEqual([]);

            record.reset({amount: 6});
            expect([record.amount, record.double, record.total]).toEqual([6, 12, 13]);
            expect(dirty('amount', 'double', 'total')).toEqual([false, false, true]);
            expect(baselineChanges).toEqual([[record, false], [record, true]]);
            expect(storeChanges).toEqual([['amount', 'double', 'total']]);
            expect(observed).toEqual(storeChanges);

            record.set({name: 'Alpha', other: 3});
            expect(record.isModified).toBe(false);
        } finally {
            stop();
            store.destroy()
        }
    });

    test('forwards a lazy filtered record baseline to the owning Store without changing its projection', () => {
        const store = Neo.create(Store, {
            autoInitRecords: false,
            model          : {trackModifiedFields: true, fields: [{name: 'id'}, {name: 'name'}, {name: 'visible', type: 'Boolean'}]},
            data           : [{id: 'a', name: 'Alpha', visible: false}, {id: 'b', name: 'Beta', visible: true}],
            filters        : [{property: 'visible', value: true}]
        });

        try {
            const record = store.allItems.get('a'),
                  events = [];
            store.on('recordBaselineChange', ({record}) => events.push(record));
            record.name = 'Accepted';
            record.reset({name: 'Accepted'});

            expect(record.isModifiedField('name')).toBe(false);
            expect(events).toEqual([record]);
            expect(store.count).toBe(1);
            expect(store.getAt(0).id).toBe('b');
        } finally {
            store.destroy()
        }
    });

    for (const trackModifiedFields of [false, true]) {
        test(`scoped field adoption restores exact values, calculated fields and version (tracking=${trackModifiedFields})`, () => {
            const schema = Neo.create(Model, {trackModifiedFields, fields: [
                {name: 'id'}, {name: 'amount', type: 'Integer'},
                {name: 'double', calculate: data => 2 * data.amount},
                {name: 'details', fields: [{name: 'note'}]},
                {name: 'check', convert(value) {
                    if (value === 'refused') throw Error('refused value');
                    return value
                }}
            ]});
            const store    = Neo.create(Store, {model: schema, data: [{id: 'first', amount: 1}, {id: 'last', amount: 2}]});
            const first    = store.get('first'), last = store.get('last');
            const observed = [];
            let   sealed   = false;
            store.on('recordChange', ({record, fields}) => {
                observed.push([record.id, sealed, first.double, last.double, fields.map(field => field.name)])
            });
            const before  = [first, last].map(row => ({data: row.toJSON(), version: row.version, dirty: row.isModified}));
            const updates = [{record: first, fields: {amount: 3, 'details.note': 'new'}},
                {record: last, fields: {amount: 3, check: 'refused'}}];
            expect(() => RecordFactory.applyPreparedFields(store.model, updates)).toThrow('refused value');
            expect(observed).toEqual([]);
            for (const [i, record] of [first, last].entries()) {
                expect({data: record.toJSON(), version: record.version, dirty: record.isModified}).toEqual(before[i])
            }
            updates[1].fields.check = 'accepted';
            expect(RecordFactory.applyPreparedFields(store.model, updates, () => { sealed = true })).toEqual([]);
            expect(observed).toEqual([
                ['first', true, 6, 6, ['amount', 'details.note', 'double']],
                ['last', true, 6, 6, ['amount', 'check', 'double']]
            ]);
            expect(first.get('details.note')).toBe('new');
            expect(last.double).toBe(6);
            expect(first.version).toBe(before[0].version + 1);
            expect(first.isModified).toBe(true);
            if (trackModifiedFields) expect(first.isModifiedField('amount')).toBe(true);
            store.destroy()
        });
    }

    test('publishes the same converted values and field deltas as an ordinary native set', () => {
        const schema = Neo.create(Model, {fields: [
            {name: 'id'}, {name: 'quantity', type: 'Integer'},
            {name: 'tags', convert(input) {
                if (input === 'invalid') throw Error('invalid tags');
                return input.split(',')
            }}
        ]});
        const store = Neo.create(Store, {model: schema, data: ['ordinary', 'prepared'].map(id =>
            ({id, quantity: 1, tags:'a,b'}))});
        const ordinary = store.get('ordinary'), prepared = store.get('prepared'), seen = new Map();
        store.on('recordChange', ({record, fields}) => seen.set(record.id, fields));
        const fields = {quantity: '7', tags: 'c,d'};
        ordinary.set(fields);
        expect(RecordFactory.applyPreparedFields(store.model, [{record: prepared, fields}])).toEqual([]);
        expect(seen.get('prepared')).toEqual(seen.get('ordinary'));
        expect(prepared.quantity).toBe(7);
        expect(prepared.tags).toEqual(['c', 'd']);
        const before = prepared.version;
        seen.clear();
        expect(() => RecordFactory.applyPreparedFields(store.model,
            [{record: prepared, fields: {quantity:'9', tags:'invalid'}}])).toThrow('invalid tags');
        expect([prepared.quantity, prepared.tags, prepared.version, seen.size]).toEqual([7, ['c', 'd'], before, 0]);
        prepared.set = () => {};
        expect(() => RecordFactory.applyPreparedFields(store.model, [{record: prepared, fields}])).toThrow('bypassed');
        store.destroy()
    });

    test('retains committed values on observer failure and refuses a foreign or retired row before writing', () => {
        const rows   = [{id: 'a', name: 'A'}, {id: 'b', name: 'B'}];
        const store  = Neo.create(Store, {model, data: rows});
        const a      = store.get('a'), b = store.get('b'), fault = Error('observer');
        const values = [], recordValues = [], recordFault = Error('record observer');
        store.on('recordChange', ({record}) => {
            values.push([record.id, a.name, b.name]);
            if (record === a) throw fault
        });
        RecordFactory.observeRecord(a, () => { throw recordFault });
        RecordFactory.observeRecord(a, () => recordValues.push([a.name, b.name]));
        const updates = [a, b].map(record => ({record, fields: {name: record.name.toLowerCase()}}));
        expect(RecordFactory.applyPreparedFields(store.model, updates)).toEqual([fault, recordFault]);
        expect(values).toEqual([['a','a','b'], ['b','a','b']]);
        expect(recordValues).toEqual([['a', 'b']]);
        const detached   = RecordFactory.createRecord(store.model, {id:'a', name:'detached'});
        const otherModel = Neo.create(Model, {fields: [{name:'id'}, {name:'name'}]});
        const foreign    = RecordFactory.createRecord(otherModel, {id:'foreign', name:'foreign'});
        for (const record of [detached, foreign]) {
            expect(() => RecordFactory.applyPreparedFields(store.model, [
                {record:a, fields:{name:'changed'}}, {record, fields:{name:'invalid'}}
            ])).toThrow('non-key');
        }
        expect([a.name, b.name, values.length]).toEqual(['a','b',2]);
        store.destroy();
        otherModel.destroy()
    });

    test('rejects keys and async adopters before invoking the writer', () => {
        const row      = RecordFactory.createRecord(model, {id:'a', name:'Ada'});
        let   invoked  = false;
        const keyEdit  = [{record: row, fields: {id:'b'}}];
        const nameEdit = [{record: row, fields: {name:'Grace'}}];
        expect(() => RecordFactory.applyPreparedFields(model, keyEdit, () => { invoked = true })).toThrow('non-key');
        expect(() => RecordFactory.applyPreparedFields(model, nameEdit, async () => { invoked = true })).toThrow('synchronous');
        expect(invoked).toBe(false);
        expect(() => RecordFactory.applyPreparedFields(model, nameEdit, () => row.set({id:'b'}))).toThrow('adopting prepared');
        expect(() => RecordFactory.applyPreparedFields(model, nameEdit, () => row.reset({name:'else'}))).toThrow('admitted native');
        expect(() => RecordFactory.applyPreparedFields(model, nameEdit, () =>
            RecordFactory.setRecordFields({model, record: row, fields: {id:'b'}}))).toThrow('admitted native');
        expect(row.id).toBe('a')
    });

    test('a store-less model protects its own key and can edit an ordinary field named id', () => {
        const schema = Neo.create(Model, {keyProperty: 'code', fields: [{name:'code'}, {name:'id'}]});
        const record = RecordFactory.createRecord(schema, {code:'k', id:1});
        expect(() => RecordFactory.applyPreparedFields(schema, [{record, fields: {code:'new'}}])).toThrow('non-key');
        expect(RecordFactory.applyPreparedFields(schema, [{record, fields: {id:2}}])).toEqual([]);
        expect([record.code, record.id]).toEqual(['k', 2]);
        schema.destroy()
    });

    test('observers receive sealed changes once and can remove or add subscriptions during publication', () => {
        const record  = RecordFactory.createRecord(model, {id:'a', name:'A'}), seen = [];
        const updates = [{record, fields:{name:'B'}}];
        let stopLater;
        const stopFirst = RecordFactory.observeRecord(record, ({fields}) => {
            seen.push(['first', fields[0].oldValue, fields[0].value]);
            stopLater();
            RecordFactory.observeRecord(record, () => seen.push(['new']))
        });
        stopLater = RecordFactory.observeRecord(record, () => seen.push(['removed']));
        expect(() => RecordFactory.applyPreparedFields(model, updates, () => { throw Error('refused') })).toThrow('refused');
        expect(seen).toEqual([]);
        record.setSilent({name:'silent'});
        expect(seen).toEqual([]);
        expect(RecordFactory.applyPreparedFields(model, updates)).toEqual([]);
        expect(seen).toEqual([['first','silent','B']]);
        stopFirst();
        record.set({name:'C'});
        expect(seen).toEqual([['first','silent','B'], ['new']])
    });

    test('Record version starts at 0 (or 1 depending on defaults) with empty data', () => {
        // When creating a record with no data and no default values,
        // no fields are marked as changed, so the version should remain at 0.
        const record = RecordFactory.createRecord(model, {});
        expect(record.version).toBe(0);
    });

    test('a field setter converts the assigned value once, like record.set() (#20848)', () => {
        const schema = Neo.create(Model, {fields: [
            {name: 'id'},
            {name: 'ms', convert: value => value * 1000},
            {name: 'address', fields: [{name: 'zip', convert: value => value * 10}]}
        ]});
        const store = Neo.create(Store, {model: schema, data: ['setter', 'set'].map(id =>
            ({id, ms: 1, address: {zip: 1}}))});
        const setter = store.get('setter'), other = store.get('set'), seen = new Map();
        store.on('recordChange', ({record, fields}) => seen.set(record.id, fields));

        setter.ms = 4;
        other.set({ms: 4});
        expect([setter.ms, other.ms]).toEqual([4000, 4000]);
        expect(seen.get('setter')).toEqual([{name: 'ms', oldValue: 1000, value: 4000}]);
        expect(seen.get('setter')).toEqual(seen.get('set'));

        seen.clear();
        setter['address.zip'] = 4;
        other.set({address: {zip: 4}});
        expect([setter.get('address.zip'), other.get('address.zip')]).toEqual([40, 40]);
        expect(seen.get('setter')).toEqual([{name: 'address.zip', oldValue: 10, value: 40}]);
        expect(seen.get('setter')).toEqual(seen.get('set'));
        store.destroy()
    });

    test('a field setter still leaves the record unchanged for a refused value (#20848)', () => {
        const schema = Neo.create(Model, {fields: [
            {name: 'id'},
            {name: 'ms',    convert: value => value * 1000, maxLength: 7},
            {name: 'code',  minLength: 2},
            {name: 'owner', nullable: false}
        ]});
        const store  = Neo.create(Store, {model: schema, data: [{id: 'a', ms: 1, code: 'ab', owner: 'me'}]});
        const record = store.get('a'), seen = [];
        store.on('recordChange', ({fields}) => seen.push(fields));
        const before = {data: record.toJSON(), version: record.version};

        record.ms    = 50000; // 50000000 is longer than maxLength
        record.code  = 'x';
        record.owner = null;

        expect({data: record.toJSON(), version: record.version}).toEqual(before);
        expect(seen).toEqual([]);
        store.destroy()
    });

    test('Record version increments on property change', () => {
        const record = RecordFactory.createRecord(model, {
            id  : '1',
            name: 'John'
        });

        expect(record.version).toBe(1);

        record.name = 'Jane';
        expect(record.version).toBe(2);

        record.age = 30;
        expect(record.version).toBe(3);
    });

    test('Record version increments once for bulk updates', () => {
        const record = RecordFactory.createRecord(model, {
            id  : '1',
            name: 'John'
        });

        expect(record.version).toBe(1);

        record.set({
            name: 'Jane',
            age : 25
        });

        expect(record.version).toBe(2);
    });

    test('Record version does not increment for identical values', () => {
        const record = RecordFactory.createRecord(model, {
            id  : '1',
            name: 'John'
        });

        expect(record.version).toBe(1);

        record.name = 'John';
        expect(record.version).toBe(1);

        record.set({
            name: 'John'
        });

        // Even though 'age' was undefined and is not set here,
        // no actual value change occurs, so version should be stable.
        expect(record.version).toBe(1);
    });

    test('Supports intermediate and leaf array bracket paths in field mappings (#4546)', () => {
        const mappedModel = Neo.create(Model, {
            fields: [
                {name: 'id',          type: 'String'},
                {name: 'firstItem',   type: 'String',  mapping: 'items[0].name'},
                {name: 'secondTag',   type: 'String',  mapping: 'tags[1]'},
                {name: 'primaryRole', type: 'String',  mapping: 'user.roles[0]'},
                {name: 'cellScore',   type: 'Integer', mapping: 'matrix[0][1].score'},
                {name: 'zeroScore',   type: 'Integer', mapping: 'scores[0]',         defaultValue: 99},
                {name: 'falseFlag',   type: 'Boolean', mapping: 'flags[1]',          defaultValue: true},
                {name: 'missingLeaf', type: 'String',  mapping: 'tags[5]',           defaultValue: 'fallback-tag'},
                {name: 'missingCell', type: 'Integer', mapping: 'emptyMatrix[0][1]', defaultValue: 42}
            ]
        });

        const rawData = {
            id         : 'rec-1',
            items      : [{name: 'Alpha'}, {name: 'Beta'}],
            tags       : ['neo', 'worker'],
            user       : {roles: ['maintainer', 'reviewer']},
            matrix     : [[{score: 10}, {score: 95}]],
            scores     : [0],
            flags      : [true, false],
            emptyMatrix: []
        };

        const record = RecordFactory.createRecord(mappedModel, rawData);

        expect(record.firstItem).toBe('Alpha');
        expect(record.secondTag).toBe('worker');
        expect(record.primaryRole).toBe('maintainer');
        expect(record.cellScore).toBe(95);
        expect(record.zeroScore).toBe(0);
        expect(record.falseFlag).toBe(false);
        expect(record.missingLeaf).toBe('fallback-tag');
        expect(record.missingCell).toBe(42);

        const parsedIntermediate = RecordFactory.parseRecordValue({
            record,
            field       : mappedModel.getField('firstItem'),
            recordConfig: {items: [{name: 'Override'}]}
        });
        expect(parsedIntermediate).toBe('Override');

        const parsedLeaf = RecordFactory.parseRecordValue({
            record,
            field       : mappedModel.getField('secondTag'),
            recordConfig: {tags: ['first', 'second']}
        });
        expect(parsedLeaf).toBe('second');

        mappedModel.destroy();
    });

    test('Neo.nsWithArrays preserves falsy leaves and returns undefined on out-of-bounds intermediates', () => {
        expect(Neo.nsWithArrays('scores[0]', false, {scores: [0, 5]})).toBe(0);
        expect(Neo.nsWithArrays('flags[1]',  false, {flags: [true, false]})).toBe(false);
        expect(Neo.nsWithArrays('grid[0][1]', false, {grid: [['a', '']]})).toBe('');
        expect(Neo.nsWithArrays('grid[3][1]', false, {grid: [['a', '']]})).toBeUndefined();
    });

    test('A Date field keeps null instead of turning it into 1970-01-01 (#20660)', () => {
        const dateModel = Neo.create(Model, {
            fields: [
                {name: 'id',       type: 'String'},
                {name: 'due',      type: 'Date'},
                {name: 'required', type: 'Date', nullable: false}
            ]
        });

        expect(RecordFactory.createRecord(dateModel, {id: '1', due: null}).due).toBeNull();
        // An explicit undefined takes parseRecordValue's null default; an omitted field is never parsed.
        expect(RecordFactory.createRecord(dateModel, {id: '2', due: undefined}).due).toBeNull();
        expect(RecordFactory.createRecord(dateModel, {id: '3'}).due).toBeUndefined();

        const iso    = '2026-11-09T10:00:00.000Z',
              record = RecordFactory.createRecord(dateModel, {id: '4', due: iso, required: iso});

        expect(record.due).toBeInstanceOf(Date);
        expect(record.due.toISOString()).toBe(iso);

        record.set({due: null});
        expect(record.due).toBeNull();

        record.set({required: null});
        expect(record.required.toISOString()).toBe(iso);

        dateModel.destroy();
    });

    test('Integer field truncates exponent-notation numbers instead of keeping only the leading digit (#24390)', () => {
        const count = value => RecordFactory.createRecord(model, {id: '1', age: value}).age;

        expect(count(1e21)).toBe(1e21);
        expect(count(5e-7)).toBe(0);
        expect(Object.is(count(-5e-7), -0)).toBe(true);
        expect(count(0.1 + 0.2 - 0.3)).toBe(0);
        expect(count(3.7)).toBe(3);
        expect(count(-3.7)).toBe(-3);
        expect(count('42')).toBe(42);
        expect(Number.isNaN(count(Infinity))).toBe(true);

        const record = RecordFactory.createRecord(model, {id: '2', age: 1});
        record.set({age: 2e-7});
        expect(record.age).toBe(0);
    });
});

/**
 * @summary Covers the nested oldValue lookup and the falsy String/Html coercion of Neo.data.RecordFactory#parseRecordValue.
 */
test.describe('Neo.data.RecordFactory nested fields and falsy coercion (#24789)', () => {
    test('a refused nested write keeps the prior value, version and recordChange', () => {
        const schema = Neo.create(Model, {fields: [
            {name: 'id'},
            {name: 'address', fields: [
                {name: 'zip', type: 'String', minLength: 5, maxLength: 5, nullable: false},
                {name: 'street', type: 'String', minLength: 2}
            ]}
        ]});
        const store  = Neo.create(Store, {model: schema, data: [{id: '1', address: {zip: '10115', street: 'Main'}}]});
        const record = store.get('1'), seen = [];
        store.on('recordChange', ({fields}) => seen.push(fields));
        const before = {data: record.toJSON(), version: record.version};

        record['address.zip'] = '12'; // shorter than minLength
        record.set({address: {zip: '1234567'}}); // longer than maxLength
        record.set({address: {zip: null, street: 'Main'}}); // not nullable
        record['address.street'] = 'x'; // shorter than minLength

        expect({data: record.toJSON(), version: record.version}).toEqual(before);
        expect(seen).toEqual([]);
        store.destroy()
    });

    test('String and Html fields coerce 0 and false but keep null and undefined', () => {
        const schema = Neo.create(Model, {fields: [
            {name: 'id'},
            {name: 'text', type: 'String'},
            {name: 'html', type: 'Html'}
        ]});
        const record = RecordFactory.createRecord(schema, {id: '1', text: 'a', html: 'b'});

        record.text = 0;
        record.html = false;
        expect([record.text, record.html]).toEqual(['0', 'false']);

        record.set({text: false, html: 0});
        expect([record.text, record.html]).toEqual(['false', '0']);

        record.set({text: '<b>kept</b>'});
        expect(record.text).toBe('kept');

        record.set({text: null, html: null});
        expect([record.text, record.html]).toEqual([null, null]);

        // A field never written stays undefined; the parse only sees values that are passed
        const fresh = RecordFactory.createRecord(schema, {id: '2'});
        expect([fresh.text, fresh.html]).toEqual([undefined, undefined]);

        schema.destroy()
    });

    test('a String key field resolves a record whose id is 0', () => {
        const model = Neo.create(Model, {keyProperty: 'id', fields: [{name: 'id', type: 'String'}, {name: 'name'}]});
        const store = Neo.create(Store, {model, data: [{id: 0, name: 'zero'}]});

        expect(store.getCanonicalKey(0)).toBe('0');
        expect(store.get('0')?.name).toBe('zero');
        expect(store.get(0)?.name).toBe('zero');

        store.destroy()
    });

});
