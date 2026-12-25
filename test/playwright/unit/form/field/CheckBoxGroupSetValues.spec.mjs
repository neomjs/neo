import {setup} from '../../../setup.mjs';

const appName = 'FormSetValuesGroupTest';

setup({
    neoConfig: {allowVdomUpdatesInTests: true, unitTestMode: true, useDomApiRenderer: true},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import Instance       from '../../../../../src/manager/Instance.mjs';
import CheckBox       from '../../../../../src/form/field/CheckBox.mjs';
import FormContainer  from '../../../../../src/form/Container.mjs';

/**
 * @summary Returns the values of the checked boxes in the given fields.
 * @param {Neo.form.field.CheckBox[]} fields
 * @returns {String[]}
 */
const checkedValues = fields => fields.filter(box => box.checked).map(box => box.value);

test.describe('Neo.form.Container#setValues() with a list for a checkbox group', () => {
    test('leaves exactly the listed boxes of a group checked', async () => {
        const form = Neo.create(FormContainer, {appName, items: [
            {module: CheckBox, name: 'toppings', value: 'a', checked: true},
            {module: CheckBox, name: 'toppings', value: 'b'}
        ]});

        await form.setValues({toppings: ['b']});
        expect(checkedValues(form.items)).toEqual(['b']);

        await form.setValues({toppings: []});
        expect(checkedValues(form.items)).toEqual([]);

        form.destroy()
    });

    test('keeps the state of a group that the values do not name', async () => {
        const form = Neo.create(FormContainer, {appName, items: [
            {module: CheckBox, name: 'toppings', value: 'a', checked: true},
            {module: CheckBox, name: 'toppings', value: 'b'},
            {module: CheckBox, name: 'sizes',    value: 's', checked: true},
            {module: CheckBox, name: 'sizes',    value: 'm'}
        ]});

        await form.setValues({toppings: ['b']});

        expect(checkedValues(form.items.filter(box => box.name === 'toppings'))).toEqual(['b']);
        expect(checkedValues(form.items.filter(box => box.name === 'sizes'))).toEqual(['s']);

        form.destroy()
    });

    test('checks the listed boxes of a group in a nested path', async () => {
        const form = Neo.create(FormContainer, {appName, items: [
            {module: CheckBox, name: 'order.toppings', value: 'a', checked: true},
            {module: CheckBox, name: 'order.toppings', value: 'b'}
        ]});

        await form.setValues({order: {toppings: ['b']}});
        expect(checkedValues(form.items)).toEqual(['b']);

        await form.setValues({order: {toppings: ['a', 'b']}});
        expect(checkedValues(form.items)).toEqual(['a', 'b']);

        form.destroy()
    })
});
