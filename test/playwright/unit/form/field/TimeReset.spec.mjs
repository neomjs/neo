import {setup} from '../../../setup.mjs';

const appName = 'TimeFieldResetTest';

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
import TimeField      from '../../../../../src/form/field/Time.mjs';

test.describe('Neo.form.field.Time#reset', () => {
    test('reset(value) sets a new clean baseline under default clearToOriginalValue', () => {
        let tf = Neo.create(TimeField, {appName, name: 'startTime', value: '09:00', required: true});

        tf.error = 'Server error';
        tf.reset('10:00');

        expect(tf.value).toBe('10:00');
        expect(tf.originalConfig.value).toBe('10:00');
        expect(tf.isDirty).toBe(false);
        expect(tf.clean).toBe(true);
        expect(tf.error).toBeFalsy();

        tf.destroy()
    });

    test('reset() clears to null with a matching baseline', () => {
        let tf = Neo.create(TimeField, {appName, value: '09:00'});

        tf.reset();

        expect(tf.value).toBeNull();
        expect(tf.originalConfig.value).toBeNull();
        expect(tf.isDirty).toBe(false);

        tf.destroy()
    });

    test('reset() normalizes 12-hour input so isDirty stays false', () => {
        let tf = Neo.create(TimeField, {appName, value: '09:00'});

        tf.reset('09:30 AM');

        expect(tf.value).toBe(tf.originalConfig.value);
        expect(tf.value).toBe('09:30');
        expect(tf.isDirty).toBe(false);

        tf.destroy()
    });

    test('clearToOriginalValue: true restores, rebaselines, and does not restore on invalid input', () => {
        let tf = Neo.create(TimeField, {appName, value: '09:00', clearToOriginalValue: true});

        tf.value = '12:00';
        tf.reset();
        expect(tf.value).toBe('09:00');
        expect(tf.isDirty).toBe(false);

        tf.reset('11:00');
        expect(tf.value).toBe('11:00');
        expect(tf.originalConfig.value).toBe('11:00');
        expect(tf.isDirty).toBe(false);

        tf.reset('not a time');
        expect(tf.value).not.toBe('11:00');

        tf.destroy()
    });
});
