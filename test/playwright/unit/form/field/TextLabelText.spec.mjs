import {setup} from '../../../setup.mjs';

const appName = 'TextFieldLabelTextUnitTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import '../../../../../src/manager/Instance.mjs';
import TextField      from '../../../../../src/form/field/Text.mjs';

test.describe('Neo.form.field.Text#labelText', () => {
    let instances;

    function createField(config) {
        const field = Neo.create(TextField, {appName, ...config});
        instances.push(field);
        return field
    }

    test.beforeEach(() => {
        instances = []
    });

    test.afterEach(() => {
        instances.forEach(instance => {
            if (instance && !instance.isDestroyed) {
                instance.destroy()
            }
        })
    });

    test('accepts null at construction and leaves the label empty', () => {
        const labelEl = createField({labelText: null}).getLabelEl();

        expect(labelEl.text).toBeUndefined();
        expect(labelEl.cn).toBeUndefined()
    });

    test('clears a string label when set to null at runtime', () => {
        const field = createField({labelText: 'Email'});

        expect(field.getLabelEl().text).toBe('Email');

        field.labelText = null;

        expect(field.getLabelEl().text).toBeUndefined();
        expect(field.getLabelEl().cn).toBeUndefined()
    });

    test('renders a VDOM object or array label into labelEl.cn', () => {
        const objectLabel = {tag: 'span', text: 'Email'},
              arrayLabel  = [{text: 'Email'}],
              field       = createField({labelText: objectLabel});

        expect(field.getLabelEl().cn).toEqual([objectLabel]);
        expect(field.getLabelEl().text).toBeUndefined();

        field.labelText = arrayLabel;

        expect(field.getLabelEl().cn).toEqual(arrayLabel)
    });

    test('leaves VDOM labels unchanged when optional text is shown', () => {
        const objectLabel = {tag: 'span', text: 'Email'},
              field       = createField({labelText: objectLabel, showOptionalText: true});

        expect(field.labelText).toEqual(objectLabel);
        expect(field.getLabelEl().cn).toEqual([objectLabel])
    });

    test('keeps no null child after labelId when the label is null', () => {
        const field = createField({labelId: '1', labelText: null}),
              cn    = field.getLabelEl().cn;

        expect(cn.map(node => node.text)).toEqual(['1', field.labelIdSeparator]);

        field.labelText = 'Email';
        field.labelText = null;

        expect(field.getLabelEl().cn).toHaveLength(2)
    });

    test('keeps the optional text append and removal for string labels', () => {
        const field = createField({labelText: 'Email', showOptionalText: true});

        expect(field.labelText).toBe('Email (Optional)');

        field.required = true;
        field.labelText = field.labelText;

        expect(field.labelText).toBe('Email')
    });
});
