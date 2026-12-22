import {setup} from '../../../setup.mjs';

const appName = 'CheckBoxLabelTextUnitTest';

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
import CheckBox from '../../../../../src/form/field/CheckBox.mjs';
import Radio    from '../../../../../src/form/field/Radio.mjs';
import Switch   from '../../../../../src/form/field/Switch.mjs';

test.describe('Neo.form.field.CheckBox#labelText', () => {
    let instances;

    function createField(config, fieldClass=CheckBox) {
        const field = Neo.create(fieldClass, {appName, ...config});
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

    test('uses a custom hidden label as the accessible name for checkbox-based fields', () => {
        [CheckBox, Radio, Switch].forEach(fieldClass => {
            const field = createField({hideLabel: true, labelText: 'Start time'}, fieldClass);

            expect(field.getInputEl()['aria-label']).toBe('Start time')
        })
    });

    test('follows label and visibility changes without exposing the default text', () => {
        const field = createField({hideLabel: true});

        expect(field.getInputEl()['aria-label']).toBeUndefined();

        field.labelText = 'Start time';
        expect(field.getInputEl()['aria-label']).toBe('Start time');

        field.labelText = 'End time';
        expect(field.getInputEl()['aria-label']).toBe('End time');

        field.hideLabel = false;
        expect(field.getInputEl()['aria-label']).toBeUndefined();

        field.hideLabel = true;
        expect(field.getInputEl()['aria-label']).toBe('End time');

        field.labelText = {text: 'End time'};
        expect(field.getInputEl()['aria-label']).toBeUndefined()
    });

    test('leaves accessible naming to a visible valueLabel', () => {
        const field = createField({
            hideLabel : true,
            labelText : 'Start time',
            valueLabel: 'Visible choice'
        });

        expect(field.getInputEl()['aria-label']).toBeUndefined();

        field.valueLabel = null;
        expect(field.getInputEl()['aria-label']).toBe('Start time');

        field.valueLabel = {text: 'Visible choice'};
        expect(field.getInputEl()['aria-label']).toBeUndefined();

        field.valueLabel = null;
        expect(field.getInputEl()['aria-label']).toBe('Start time')
    });
});
