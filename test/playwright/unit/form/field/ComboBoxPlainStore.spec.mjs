import {setup} from '../../../setup.mjs';

const appName = 'ComboBoxPlainStoreTest';

setup({appConfig: {name: appName}});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../../src/Neo.mjs';
import * as core       from '../../../../../src/core/_export.mjs';
import ComboBox        from '../../../../../src/form/field/ComboBox.mjs';
import Form            from '../../../../../src/form/Container.mjs';
import InstanceManager from '../../../../../src/manager/Instance.mjs';

const stores = {
    'an array of texts': () => ['S', 'M', 'L', 'XL'],
    'a data config'    : () => ({data: [{name: 'S'}, {name: 'M'}, {name: 'L'}, {name: 'XL'}]})
};

/**
 * @summary A combo box which gets a plain list without a model, and submits the text it displays.
 */
test.describe('Neo.form.field.ComboBox with a store without a model', () => {
    let instance;

    test.afterEach(() => {
        instance?.destroy();
        instance = null
    });

    const createField = config => instance = Neo.create(ComboBox, {appName, valueField: 'name', ...config});

    const check = (field, name) => {
        expect(field.value?.name).toBe(name);
        expect(field.inputValue).toBe(name);
        expect(field.getSubmitValue()).toBe(name)
    };

    Object.entries(stores).forEach(([title, createStore]) => {
        test(`${title}: the field selects the entry which value names`, () => {
            const field = createField({store: createStore(), value: 'S'});

            check(field, 'S');

            for (const name of ['M', 'XL', 'L', 'S']) {
                field.value = name;
                check(field, name)
            }
        });

        test(`${title}: form.setValues() selects the named entry`, async () => {
            const form = instance = Neo.create(Form, {
                appName,
                items: [{module: ComboBox, name: 'size', store: createStore(), valueField: 'name'}]
            });

            await form.setValues({size: 'M'});

            check(await form.getField('size'), 'M');
            expect(await form.getSubmitValues()).toEqual({size: 'M'})
        })
    });

    test('rows which bring an id keep it, with its type', () => {
        const field = createField({store: {data: [{id: 1, name: 'S'}, {id: 2, name: 'M'}, {id: 3, name: 'L'}]}, value: 1});

        check(field, 'S');
        expect(field.store.items.map(record => record.id)).toEqual([1, 2, 3]);

        field.value = 2;
        check(field, 'M')
    });

    test('the key of the store gets the field, whatever its name is', () => {
        const field = createField({store: {data: [{code: 7, name: 'S'}, {code: 8, name: 'M'}], keyProperty: 'code'}, value: 7});

        check(field, 'S');
        expect(field.store.items.map(record => record.code)).toEqual([7, 8])
    });

    test('a displayField or valueField which is the key stays the only field for it', () => {
        const field = createField({store: ['S', 'M'], value: 'S', valueField: 'id'});

        expect(field.inputValue).toBe('S');
        expect(field.store.model.fields.map(({name}) => name)).toEqual(['name', 'id'])
    })
});
