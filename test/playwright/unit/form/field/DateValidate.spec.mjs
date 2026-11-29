import {setup} from '../../../setup.mjs';

const appName = 'FormFieldDateValidateTest';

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

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import DateField      from '../../../../../src/form/field/Date.mjs';

/**
 * @summary Verifies `Neo.form.field.Date#validate()` and `isValid()` against `minValue` and `maxValue` bounds.
 */
test.describe('Neo.form.field.Date — validate()', () => {
    const createField = config => Neo.create(DateField, {appName, ...config});

    test('accepts values inside [minValue, maxValue], including both endpoints', () => {
        for (const value of ['2026-11-28', '2026-11-29', '2026-11-30']) {
            const field = createField({
                maxValue: '2026-11-30',
                minValue: '2026-11-28',
                value
            });

            expect(field.validate(), `should accept ${value}`).toBe(true);
            expect(field.isValid(), `isValid() should accept ${value}`).toBe(true);
            expect(field._error).toBeNull();
            field.destroy()
        }
    });

    test('rejects a value before minValue or after maxValue and surfaces error state on validate(false)', () => {
        const beforeMin = createField({
            minValue: '2026-11-28',
            value   : '2026-11-26'
        });

        expect(beforeMin.validate()).toBe(false);
        expect(beforeMin.isValid()).toBe(false);
        expect(beforeMin._error).toBe('Min value violation: 2026-11-26 / 2026-11-28');
        expect(beforeMin.cls).not.toContain('neo-invalid');

        expect(beforeMin.validate(false)).toBe(false);
        expect(beforeMin.cls).toContain('neo-invalid');
        beforeMin.destroy();

        const afterMax = createField({
            maxValue: '2026-11-30',
            value   : '2026-12-01'
        });

        expect(afterMax.validate()).toBe(false);
        expect(afterMax.isValid()).toBe(false);
        expect(afterMax._error).toBe('Max value violation: 2026-12-01 / 2026-11-30');
        expect(afterMax.validate(false)).toBe(false);
        expect(afterMax.cls).toContain('neo-invalid');
        afterMax.destroy()
    });

    test('an empty Date field with minValue and maxValue is valid unless required is true', () => {
        const optional = createField({
            maxValue: '2026-11-30',
            minValue: '2026-11-28',
            value   : null
        });

        expect(optional.validate()).toBe(true);
        expect(optional.isValid()).toBe(true);
        optional.destroy();

        const required = createField({
            maxValue: '2026-11-30',
            minValue: '2026-11-28',
            required: true,
            value   : null
        });

        expect(required.validate()).toBe(false);
        expect(required._error).toBe(required.errorTextRequired);
        required.destroy()
    });

    test('mutating minValue or maxValue re-evaluates validity against the current value', () => {
        const field = createField({value: '2026-11-28'});

        expect(field.validate(false)).toBe(true);

        field.minValue = '2026-11-29';
        expect(field.isValid()).toBe(false);
        expect(field._error).toBe('Min value violation: 2026-11-28 / 2026-11-29');

        field.minValue = '2026-11-28';
        expect(field.isValid()).toBe(true);
        expect(field._error).toBeNull();

        field.maxValue = '2026-11-27';
        expect(field.isValid()).toBe(false);
        expect(field._error).toBe('Max value violation: 2026-11-28 / 2026-11-27');

        field.destroy()
    })
});
