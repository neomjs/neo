import {setup} from '../../../setup.mjs';

const appName = 'ComboBoxSubmitValueTest';

setup({appConfig: {name: appName}});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../../src/Neo.mjs';
import * as core       from '../../../../../src/core/_export.mjs';
import ComboBox        from '../../../../../src/form/field/ComboBox.mjs';
import Form            from '../../../../../src/form/Container.mjs';
import InstanceManager from '../../../../../src/manager/Instance.mjs';

test.describe('Neo.form.field.ComboBox submission', () => {
    for (const goldId of [2, 11]) {
        test(`Clear and Reset restore the accepted record when Gold has key ${goldId}`, async () => {
            const form = Neo.create(Form, {
                appName,
                items: [{
                    module              : ComboBox,
                    clearToOriginalValue: true,
                    name                : 'plan',
                    store               : {
                        data: [
                            {id: 7, name: 'Free', code: 2},
                            {id: 8, name: 'Paid', code: 3},
                            {id: goldId, name: 'Gold', code: 4}
                        ],
                        model: {fields: [{name: 'id'}, {name: 'name'}, {name: 'code'}]}
                    },
                    valueField: 'code'
                }]
            });

            try {
                const field = await form.getField('plan'),
                      check = async (id, name, plan, dirty) => {
                          expect(field.value?.id).toBe(id);
                          expect(field.inputValue).toBe(name);
                          expect(await form.getSubmitValues()).toEqual({plan});
                          expect(field.isDirty).toBe(dirty);
                          expect(field.cls.includes('neo-is-dirty')).toBe(dirty)
                      };

                field.reset(7);
                await check(7, 'Free', 2, false);

                field.value = 8;
                await check(8, 'Paid', 3, true);
                field.clear();
                await check(7, 'Free', 2, false);

                field.value = goldId;
                await check(goldId, 'Gold', 4, true);
                field.reset();
                await check(7, 'Free', 2, false);

                field.reset(8);
                field.value = 7;
                field.clear();
                await check(8, 'Paid', 3, false);

                field.clearToOriginalValue = false;
                field.clear();
                expect(field.value).toBeNull();
                expect(field.isDirty).toBe(true);

                field.valueField = 'id';
                field.clearToOriginalValue = true;
                field.reset(7);
                field.value = 8;
                field.clear();
                await check(7, 'Free', 7, false)
            } finally {
                form.destroy()
            }
        })
    }

    test('a parked key resolves once and restoration uses the current Store, even with a shared code', () => {
        const plans = name => [{id: 7, name, code: 0}, {id: 9, name: 'Other', code: 0}],
              store = data => ({data, model: {fields: [{name: 'id'}, {name: 'name'}, {name: 'code'}]}}),
              field = Neo.create(ComboBox, {appName, clearToOriginalValue: true, store: store([]), value: 7, valueField: 'code'});

        try {
            field.store.data = plans('First');
            expect(field.value.id).toBe(7);
            expect(field.isDirty).toBe(false);

            field.value = 9;
            expect(field.isDirty).toBe(false);
            expect(field.getTrigger('clear').getHiddenState()).toBe(false);

            field.store = store(plans('Updated'));
            field.clear();
            expect(field.value).toBe(field.store.get(7));
            expect(field.inputValue).toBe('Updated');
            expect(field.getTrigger('clear').getHiddenState()).toBe(true);

            field.value = 9;
            field.reset(9);
            field.value = 7;
            field.reset();
            expect(field.value).toBe(field.store.get(9))
        } finally {
            field.destroy()
        }
    });

    for (const valueField of ['id', 'code']) {
        test(`a late Store resolves the accepted key independently of a newer choice (${valueField})`, () => {
            const field = Neo.create(ComboBox, {
                appName,
                clearToOriginalValue: true,
                store               : {autoLoad: false, model: {fields: [{name: 'id'}, {name: 'name'}, {name: 'code'}]}},
                value               : 7,
                valueField
            });

            try {
                field.value = 8;
                field.store.data = [{id: 7, name: 'Free', code: 0}, {id: 8, name: 'Paid', code: 7}];

                expect(field.value).toBe(field.store.get(8));
                expect(field.isDirty).toBe(true);
                expect(field.cls.includes('neo-is-dirty')).toBe(true);

                field.clear();
                expect(field.value).toBe(field.store.get(7));
                expect(field.inputValue).toBe('Free');
                expect(field.getSubmitValue()).toBe(valueField === 'id' ? 7 : 0);
                expect(field.isDirty).toBe(false);
                expect(field.cls.includes('neo-is-dirty')).toBe(false)
            } finally {
                field.destroy()
            }
        })
    }

    for (const emptyValue of [null, '(none)']) {
        test(`keeps selected codes distinct from emptyValue ${emptyValue}`, async () => {
            // The Store key identifies a record. Its code is the value the form should send.
            const codes = [0, '0', false, '', 1],
                  data  = codes.map((code, index) => ({id: index + 7, name: 'Plan ' + index, code}));

            data.push({id: 12, name: 'Null code', code: null}, {id: 13, name: 'No code'});

            const form = Neo.create(Form, {
                appName,
                items: [{
                    module    : ComboBox,
                    emptyValue,
                    name      : 'plan',
                    store     : {data, model: {fields: [{name: 'id'}, {name: 'name'}, {name: 'code'}]}},
                    valueField: 'code'
                }]
            });

            try {
                const field = await form.getField('plan');

                expect(field.getSubmitValue()).toBe(emptyValue);
                expect(field.isDirty).toBe(false);

                for (const [index, code] of codes.entries()) {
                    field.value = index + 7;

                    expect(field.toJSON().value.code).toBe(code);
                    expect(field.getSubmitValue()).toBe(code);
                    expect(await form.getSubmitValues()).toEqual({plan: code});
                    expect(form.toJSON().values).toEqual({plan: code});
                    expect(field.isDirty).toBe(true)
                }

                for (const id of [12, 13]) {
                    field.value = id;
                    expect(field.value.id).toBe(id);
                    expect(field.getSubmitValue()).toBe(emptyValue);
                    expect(field.isDirty).toBe(false)
                }

                field.reset(7);
                expect(field.getSubmitValue()).toBe(0);
                expect(field.isDirty).toBe(false);

                field.value = null;
                expect(field.getSubmitValue()).toBe(emptyValue);
                expect(field.isDirty).toBe(true)
            } finally {
                form.destroy()
            }
        })
    }
});
