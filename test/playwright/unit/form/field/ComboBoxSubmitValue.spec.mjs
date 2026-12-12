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
